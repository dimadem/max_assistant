import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Max from "max-api";
import { packageRoot } from "../shared/package-root.ts";
import { createBridgeServer } from "./bridge-server.ts";
import { lineParser, type StreamEvent, statusFor } from "./claude-stream.ts";
import { encodeText, UI_IN, type UIInSelector } from "./ui-protocol.ts";

const scriptDir = dirname(fileURLToPath(import.meta.url));
// Built: scriptDir = <root>/code. Run from source: <root>/src/chat.
const PROJECT_ROOT = packageRoot(scriptDir);
const BRIDGE_INFO = join(PROJECT_ROOT, ".bridge.json");
const MCP_CONFIG = join(PROJECT_ROOT, ".mcp.json");
const UI_URL = `file://${join(PROJECT_ROOT, "ui", "index.html")}`;

// One claude run at a time; it resumes the same session.
let running = false;
const CLAUDE_TIMEOUT_MS = 120_000;

const BRIDGE_FIRST_PORT = 7474;
const BRIDGE_PORT_ATTEMPTS = 20;
const BRIDGE_TIMEOUT_MS = 10_000;

// Continues the same Claude session across prompts so the agent remembers
// prior messages. Reset by the "clear" handler.
let currentSessionId: string | null = null;

// Tool usage rules live in the MCP server's `instructions` so every client
// (this chat, Claude Desktop, Claude Code) gets them. Only chat-specific
// context here.
const SYSTEM_PROMPT = [
	"You are a Max/MSP assistant embedded in a chat panel inside Max.",
	"The user is looking at their patch; build and edit it with the max-msp MCP tools.",
	"Answer in the user's language. Be concise.",
].join(" ");

// Build PATH that includes common Mac install locations for claude and bun.
// node.script inherits a stripped env from Max, so we add the usual locations.
const HOME = process.env["HOME"] ?? "";
const CLI_PATH = [
	`${HOME}/.local/bin`,
	`${HOME}/.bun/bin`,
	"/opt/homebrew/bin",
	"/usr/local/bin",
	"/usr/bin",
	"/bin",
	process.env["PATH"] ?? "",
].join(":");

// Text payloads go through encodeText so multi-word strings survive Max's
// atom boundary (the jweb side reassembles via decodeText).
function sendText(selector: UIInSelector, text: string): void {
	Max.outlet(selector, encodeText(text));
}

function setBusy(on: boolean): void {
	Max.outlet(UI_IN.busy, on ? 1 : 0);
}

function setStatus(text: string): void {
	sendText(UI_IN.status, text);
}

// Every run ends here exactly once: report the error (if any) and unlock the chat.
function finish(error: string | null): void {
	running = false;
	setBusy(false);
	if (error) {
		Max.post(error);
		sendText(UI_IN.appendError, error);
	}
	setStatus("ready");
}

function claudeArgs(prompt: string): string[] {
	const args = [
		"--print",
		prompt,
		"--permission-mode",
		"bypassPermissions",
		"--mcp-config",
		MCP_CONFIG,
		"--strict-mcp-config", // ignore the user's global MCP servers
		"--output-format",
		"stream-json",
		"--verbose",
		"--append-system-prompt",
		SYSTEM_PROMPT,
	];
	if (currentSessionId) {
		Max.post(`Running claude (resume ${currentSessionId.slice(0, 8)}…)`);
		return [...args, "--resume", currentSessionId];
	}
	currentSessionId = randomUUID();
	Max.post(`Running claude (new session ${currentSessionId.slice(0, 8)}…)`);
	return [...args, "--session-id", currentSessionId];
}

// Shows progress and the final answer; returns the error of a failed run, else null.
function handleEvent(ev: StreamEvent): string | null {
	const status = statusFor(ev);
	if (status) setStatus(status);
	if (ev.type !== "result") return null;
	if (ev.isError) return `Claude error: ${ev.result ?? "(no message)"}`;
	// Keep the session id from Claude in case it differs (forked session, etc).
	currentSessionId = ev.sessionId ?? currentSessionId;
	const text = ev.result?.trim() ?? "";
	if (text) sendText(UI_IN.appendAssistant, text);
	return null;
}

function spawnClaude(prompt: string): void {
	let resultError: string | null = null; // from the "result" event; reported on close
	let timedOut = false;
	const child = spawn("claude", claudeArgs(prompt), {
		cwd: PROJECT_ROOT,
		env: { ...process.env, PATH: CLI_PATH },
	});
	child.stdin.end(); // prevent "No stdin data received" warning

	const feed = lineParser(
		(ev) => {
			resultError = handleEvent(ev) ?? resultError;
		},
		(line, e) => Max.post(`stream parse error: ${e}; line=${line.slice(0, 200)}`),
	);
	child.stdout.on("data", (chunk: Buffer) => feed(chunk.toString()));
	child.stderr.on("data", (chunk: Buffer) => {
		const line = chunk.toString().trim();
		if (line) Max.post(`[claude] ${line}`);
	});

	const timer = setTimeout(() => {
		timedOut = true;
		child.kill("SIGTERM");
	}, CLAUDE_TIMEOUT_MS);

	child.on("close", (code: number | null) => {
		clearTimeout(timer);
		if (timedOut) finish(`Claude timed out after ${CLAUDE_TIMEOUT_MS / 1000}s`);
		else if (resultError) finish(resultError);
		else if (code !== 0) finish(`Claude exited with code ${code}`);
		else finish(null);
	});
	// Spawn failure: "close" never follows.
	child.on("error", (err: Error) => {
		clearTimeout(timer);
		finish(`Failed to start claude: ${err.message}`);
	});
}

// Reassemble a user prompt that Max may have split into multiple atoms.
function joinArgs(args: unknown[]): string {
	return args.map(String).join(" ");
}

const bridge = createBridgeServer((json) => Max.outlet("bridge", "command", json), BRIDGE_TIMEOUT_MS);

Max.addHandlers({
	prompt: (...args: unknown[]) => {
		const text = joinArgs(args).trim();
		if (!text) return;
		// Chat commands handled locally (the 📌 button sends these too).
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
		Max.outlet("bridge", "reset"); // next command re-picks the target patch
		Max.outlet(UI_IN.clearChat);
		setStatus("ready");
		Max.post("Session cleared");
	},
	bridgeResult: (...args: unknown[]) => bridge.handleResult(joinArgs(args)),
	// [v8] reports which patch the agent will edit; forward to the chat header.
	target: (...args: unknown[]) => sendText(UI_IN.target, joinArgs(args)),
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

// Tell [jweb] which page to load. Doing it from here (instead of hardcoding
// @url in the .maxpat) keeps the project portable — the path is computed
// from PROJECT_ROOT. Message goes jweb ← [route bridge] (right outlet) ← us.
Max.outlet("url", UI_URL);

setStatus("ready");
Max.outlet("bridge", "report"); // [v8] reports before we're up; ask again
Max.post(`Assistant ready. UI: ${UI_URL}`);
