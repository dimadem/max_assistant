// src/chat/chat.ts
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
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

// src/chat/claude-stream.ts
var isRecord = (v) => typeof v === "object" && v !== null;
var stringOrNull = (v) => typeof v === "string" ? v : null;
function parseBlock(raw) {
  if (!isRecord(raw))
    return { type: "other" };
  if (raw["type"] === "text")
    return { type: "text" };
  if (raw["type"] === "tool_use")
    return { type: "tool_use", name: stringOrNull(raw["name"]) ?? "tool" };
  return { type: "other" };
}
function parseEvent(raw) {
  if (!isRecord(raw))
    return { type: "other" };
  if (raw["type"] === "assistant") {
    const message = raw["message"];
    const content = isRecord(message) && Array.isArray(message["content"]) ? message["content"] : [];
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
var MCP_CONFIG = join2(PROJECT_ROOT, ".mcp.json");
var UI_URL = `file://${join2(PROJECT_ROOT, "ui", "index.html")}`;
var running = false;
var CLAUDE_TIMEOUT_MS = 120000;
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
  currentSessionId = randomUUID();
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
  target: (...args) => sendText(UI_IN.target, joinArgs(args))
});
Max.outlet("url", UI_URL);
setStatus("ready");
Max.outlet("bridge", "report");
Max.post(`Assistant ready. UI: ${UI_URL}`);
