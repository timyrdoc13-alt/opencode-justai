#!/usr/bin/env node
/**
 * Локальный OpenAI-совместимый мост → Jay Copilot Apps API (Just AI).
 * OpenCode (десктоп или CLI) указывает baseURL: http://127.0.0.1:8787/v1
 *
 * Переменные окружения:
 *   JAYCOPILOT_API_KEY          — обязательно (из панели Jay Copilot)
 *   JAYCOPILOT_CONVERSATION_ID  — UUID диалога (GET …/api/appsAdapter/conversations)
 *   PORT                        — по умолчанию 8787
 */
import http from "node:http";
import { randomUUID } from "node:crypto";

const PORT = Number(process.env.PORT || 8787);
const KEY = process.env.JAYCOPILOT_API_KEY || "";
const CONV = process.env.JAYCOPILOT_CONVERSATION_ID || "";
const JAY_BASE = "https://app.jaycopilot.com/api/appsAdapter";

function extractUserText(messages) {
  if (!Array.isArray(messages)) return "";
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const c = m.content;
    if (typeof c === "string") return c;
    if (Array.isArray(c)) {
      return c
        .map((part) => {
          if (typeof part === "string") return part;
          if (part && part.type === "text" && part.text) return part.text;
          return "";
        })
        .filter(Boolean)
        .join("\n");
    }
  }
  return "";
}

async function jaySendMessage(text) {
  const fd = new FormData();
  fd.set("text", text);
  const r = await fetch(`${JAY_BASE}/conversations/${CONV}/message`, {
    method: "POST",
    headers: { "X-Api-Key": KEY },
    body: fd,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(data.message || data.error || r.statusText);
    err.detail = data;
    throw err;
  }
  const texts = (data.content || [])
    .filter((c) => c.type === "text")
    .map((c) => c.text);
  return texts.join("\n") || JSON.stringify(data);
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function sseChunk(id, model, delta, finish) {
  return (
    "data: " +
    JSON.stringify({
      id,
      object: "chat.completion.chunk",
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [
        { index: 0, delta: finish ? {} : delta, finish_reason: finish || null },
      ],
    }) +
    "\n\n"
  );
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);

  if (req.method === "GET" && url.pathname === "/v1/models") {
    return sendJson(res, 200, {
      object: "list",
      data: [
        {
          id: "gpt-jay-bridge",
          object: "model",
          created: 0,
          owned_by: "jaycopilot-bridge",
        },
      ],
    });
  }

  if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
    if (!KEY) {
      return sendJson(res, 500, {
        error: { message: "Задайте JAYCOPILOT_API_KEY." },
      });
    }
    if (!CONV) {
      return sendJson(res, 500, {
        error: {
          message:
            "Задайте JAYCOPILOT_CONVERSATION_ID (UUID из GET /conversations).",
        },
      });
    }
    let raw = "";
    for await (const ch of req) raw += ch;
    let body;
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return sendJson(res, 400, { error: { message: "Invalid JSON body" } });
    }
    const stream = Boolean(body.stream);
    const model = body.model || "gpt-jay-bridge";
    const userText = extractUserText(body.messages);
    if (!userText.trim()) {
      return sendJson(res, 400, {
        error: { message: "В messages[] нет текста пользователя." },
      });
    }

    let reply;
    try {
      reply = await jaySendMessage(userText);
    } catch (e) {
      return sendJson(res, 502, {
        error: { message: String(e.message), detail: e.detail },
      });
    }

    const id = "chatcmpl-" + randomUUID();

    if (!stream) {
      return sendJson(res, 200, {
        id,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: reply },
            finish_reason: "stop",
          },
        ],
      });
    }

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(sseChunk(id, model, { role: "assistant", content: "" }));
    res.write(sseChunk(id, model, { content: reply }));
    res.write(sseChunk(id, model, {}, "stop"));
    res.write("data: [DONE]\n\n");
    return res.end();
  }

  if (req.method === "GET" && url.pathname === "/healthz") {
    return sendJson(res, 200, {
      ok: true,
      conversationId: CONV || null,
      hasKey: Boolean(KEY),
    });
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
});

server.listen(PORT, "127.0.0.1", () => {
  console.error(
    `[jaycopilot-bridge] http://127.0.0.1:${PORT}/v1  → Jay Copilot conv ${CONV || "(не задан)"}`,
  );
});
