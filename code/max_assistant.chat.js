// src/chat/chat.ts
import { spawn } from "node:child_process";
import { randomUUID as randomUUID2 } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { dirname as dirname2, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
import Max from "max-api";

// src/shared/package-root.ts
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
function packageRoot(from) {
  let dir = dirname(from);
  while (true) {
    if (existsSync(join(dir, "package-info.json")))
      return dir;
    const parent = dirname(dir);
    if (parent === dir)
      return dirname(from);
    dir = parent;
  }
}

// src/chat/bridge-server.ts
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
var isRecord = (v) => typeof v === "object" && v !== null;
function createBridgeServer(sendToMax, timeoutMs) {
  const token = randomUUID();
  const pending = new Map;
  function handleResult(json) {
    let reply;
    try {
      reply = JSON.parse(json);
    } catch {
      return;
    }
    if (!isRecord(reply))
      return;
    const { requestId, ...result } = reply;
    if (typeof requestId !== "string" || typeof result["ok"] !== "boolean")
      return;
    const done = pending.get(requestId);
    if (!done)
      return;
    pending.delete(requestId);
    done({ ...result, ok: result["ok"] });
  }
  function dispatch(cmd) {
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        resolve({
          ok: false,
          error: `Max did not answer "${cmd["type"]}" within ${timeoutMs} ms (is [v8 max_assistant.bridge.js] loaded?)`
        });
      }, timeoutMs);
      pending.set(requestId, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      sendToMax(JSON.stringify({ ...cmd, requestId }));
    });
  }
  const server = createServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method !== "POST" || req.url !== "/command")
      return send(404, { ok: false, error: "not found" });
    if (req.headers["x-bridge-token"] !== token)
      return send(403, { ok: false, error: "bad token" });
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", async () => {
      let cmd;
      try {
        cmd = JSON.parse(body);
      } catch {
        return send(400, { ok: false, error: "invalid JSON" });
      }
      if (!isRecord(cmd) || typeof cmd["type"] !== "string")
        return send(400, { ok: false, error: "missing type" });
      send(200, await dispatch(cmd));
    });
  });
  function listen(firstPort, attempts) {
    return new Promise((resolve, reject) => {
      let port = firstPort;
      const tryNext = () => {
        server.once("error", (e) => {
          if (e.code === "EADDRINUSE" && port < firstPort + attempts - 1) {
            port++;
            tryNext();
          } else
            reject(e);
        });
        server.listen(port, "127.0.0.1", () => resolve({ port, token }));
      };
      tryNext();
    });
  }
  return { handleResult, dispatch, listen, close: () => server.close() };
}

// src/chat/claude-stream.ts
var isRecord2 = (v) => typeof v === "object" && v !== null;
var stringOrNull = (v) => typeof v === "string" ? v : null;
function parseBlock(raw) {
  if (!isRecord2(raw))
    return { type: "other" };
  if (raw["type"] === "text")
    return { type: "text" };
  if (raw["type"] === "tool_use")
    return { type: "tool_use", name: stringOrNull(raw["name"]) ?? "tool" };
  return { type: "other" };
}
function parseEvent(raw) {
  if (!isRecord2(raw))
    return { type: "other" };
  if (raw["type"] === "assistant") {
    const message = raw["message"];
    const content = isRecord2(message) && Array.isArray(message["content"]) ? message["content"] : [];
    return { type: "assistant", content: content.map(parseBlock) };
  }
  if (raw["type"] === "result") {
    return {
      type: "result",
      isError: raw["is_error"] === true,
      result: stringOrNull(raw["result"]),
      sessionId: stringOrNull(raw["session_id"])
    };
  }
  return { type: "other" };
}
function lineParser(onEvent, onBadLine) {
  let buffer = "";
  return (chunk) => {
    buffer += chunk;
    const lines = buffer.split(`
`);
    buffer = lines.pop() ?? "";
    for (const line of lines.map((l) => l.trim()).filter(Boolean)) {
      try {
        onEvent(parseEvent(JSON.parse(line)));
      } catch (e) {
        onBadLine(line, e);
      }
    }
  };
}
function shortToolName(name) {
  return name.split("__").pop() || name;
}
function statusFor(ev) {
  if (ev.type !== "assistant")
    return null;
  for (const block of ev.content)
    if (block.type === "tool_use")
      return `claude · ${shortToolName(block.name)}`;
  return ev.content.some((block) => block.type === "text") ? "claude · writing…" : null;
}

// src/chat/ui-protocol.ts
var UI_IN = {
  appendAssistant: "appendAssistant",
  appendError: "appendError",
  status: "status",
  busy: "busy",
  clearChat: "clearChat",
  target: "target"
};
var encodeText = (text) => JSON.stringify({ text });

// src/chat/chat.ts
var scriptDir = dirname2(fileURLToPath(import.meta.url));
var PROJECT_ROOT = packageRoot(scriptDir);
var BRIDGE_INFO = join2(PROJECT_ROOT, ".bridge.json");
var MCP_CONFIG = join2(PROJECT_ROOT, ".mcp.json");
var UI_URL = `file://${join2(PROJECT_ROOT, "ui", "index.html")}`;
var running = false;
var CLAUDE_TIMEOUT_MS = 120000;
var BRIDGE_FIRST_PORT = 7474;
var BRIDGE_PORT_ATTEMPTS = 20;
var BRIDGE_TIMEOUT_MS = 1e4;
var currentSessionId = null;
var SYSTEM_PROMPT = [
  "You are a Max/MSP assistant embedded in a chat panel inside Max.",
  "The user is looking at their patch; build and edit it with the max-msp MCP tools.",
  "Answer in the user's language. Be concise."
].join(" ");
var HOME = process.env["HOME"] ?? "";
var CLI_PATH = [
  `${HOME}/.local/bin`,
  `${HOME}/.bun/bin`,
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/usr/bin",
  "/bin",
  process.env["PATH"] ?? ""
].join(":");
function sendText(selector, text) {
  Max.outlet(selector, encodeText(text));
}
function setBusy(on) {
  Max.outlet(UI_IN.busy, on ? 1 : 0);
}
function setStatus(text) {
  sendText(UI_IN.status, text);
}
function finish(error) {
  running = false;
  setBusy(false);
  if (error) {
    Max.post(error);
    sendText(UI_IN.appendError, error);
  }
  setStatus("ready");
}
function claudeArgs(prompt) {
  const args = [
    "--print",
    prompt,
    "--permission-mode",
    "bypassPermissions",
    "--mcp-config",
    MCP_CONFIG,
    "--strict-mcp-config",
    "--output-format",
    "stream-json",
    "--verbose",
    "--append-system-prompt",
    SYSTEM_PROMPT
  ];
  if (currentSessionId) {
    Max.post(`Running claude (resume ${currentSessionId.slice(0, 8)}…)`);
    return [...args, "--resume", currentSessionId];
  }
  currentSessionId = randomUUID2();
  Max.post(`Running claude (new session ${currentSessionId.slice(0, 8)}…)`);
  return [...args, "--session-id", currentSessionId];
}
function handleEvent(ev) {
  const status = statusFor(ev);
  if (status)
    setStatus(status);
  if (ev.type !== "result")
    return null;
  if (ev.isError)
    return `Claude error: ${ev.result ?? "(no message)"}`;
  currentSessionId = ev.sessionId ?? currentSessionId;
  const text = ev.result?.trim() ?? "";
  if (text)
    sendText(UI_IN.appendAssistant, text);
  return null;
}
function spawnClaude(prompt) {
  let resultError = null;
  let timedOut = false;
  const child = spawn("claude", claudeArgs(prompt), {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PATH: CLI_PATH }
  });
  child.stdin.end();
  const feed = lineParser((ev) => {
    resultError = handleEvent(ev) ?? resultError;
  }, (line, e) => Max.post(`stream parse error: ${e}; line=${line.slice(0, 200)}`));
  child.stdout.on("data", (chunk) => feed(chunk.toString()));
  child.stderr.on("data", (chunk) => {
    const line = chunk.toString().trim();
    if (line)
      Max.post(`[claude] ${line}`);
  });
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGTERM");
  }, CLAUDE_TIMEOUT_MS);
  child.on("close", (code) => {
    clearTimeout(timer);
    if (timedOut)
      finish(`Claude timed out after ${CLAUDE_TIMEOUT_MS / 1000}s`);
    else if (resultError)
      finish(resultError);
    else if (code !== 0)
      finish(`Claude exited with code ${code}`);
    else
      finish(null);
  });
  child.on("error", (err) => {
    clearTimeout(timer);
    finish(`Failed to start claude: ${err.message}`);
  });
}
function joinArgs(args) {
  return args.map(String).join(" ");
}
var bridge = createBridgeServer((json) => Max.outlet("bridge", "command", json), BRIDGE_TIMEOUT_MS);
Max.addHandlers({
  prompt: (...args) => {
    const text = joinArgs(args).trim();
    if (!text)
      return;
    if (text === "/pin" || text === "/unpin") {
      Max.outlet("bridge", text.slice(1));
      return;
    }
    if (running) {
      setStatus("busy — wait for the current answer");
      return;
    }
    running = true;
    setBusy(true);
    setStatus("running claude…");
    spawnClaude(text);
  },
  clear: () => {
    currentSessionId = null;
    Max.outlet("bridge", "reset");
    Max.outlet(UI_IN.clearChat);
    setStatus("ready");
    Max.post("Session cleared");
  },
  bridgeResult: (...args) => bridge.handleResult(joinArgs(args)),
  target: (...args) => sendText(UI_IN.target, joinArgs(args))
});
try {
  const info = await bridge.listen(BRIDGE_FIRST_PORT, BRIDGE_PORT_ATTEMPTS);
  writeFileSync(BRIDGE_INFO, JSON.stringify(info));
  Max.post(`Bridge listening on 127.0.0.1:${info.port}`);
} catch (e) {
  Max.post(`Bridge failed to start: ${e}`);
}
process.on("exit", () => {
  try {
    unlinkSync(BRIDGE_INFO);
  } catch {}
});
Max.outlet("url", UI_URL);
setStatus("ready");
Max.outlet("bridge", "report");
Max.post(`Assistant ready. UI: ${UI_URL}`);
