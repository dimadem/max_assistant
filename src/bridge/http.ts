/**
 * HTTP transport (Max 9.2+). The script serves POST 127.0.0.1:<port>/command
 * itself — header x-bridge-token, body { type, ...params } — and writes
 * <package>/.bridge.json { port, version }. The token is in
 * <package>/.bridge-token, made by the MCP server.
 * The server handle lives in the shared Global so a bridge that starts, or a
 * script reload (autowatch), can close the previous one instead of leaking its
 * port.
 */

import { BRIDGE_VERSION, type BridgeCommand, type BridgeInfo, type BridgeReply } from "../shared/bridge-contract.ts";
import { execute } from "./commands.ts";
import { parseCommand, refusal } from "./request.ts";
import { BRIDGE_ID, shared } from "./shared.ts";

const FIRST_PORT = 7474;
const PORT_ATTEMPTS = 20;
let started = false;
/** The server of this script, and what it wrote to .bridge.json */
let own: { server: MaxHttpServer; info: string } | null = null;

// <package>/javascript/max_assistant.bridge.js → <package>/<name>
function packageFile(name: string): string {
	const f = new File("max_assistant.bridge.js", "read");
	const folder = f.foldername;
	f.close();
	return `${folder.replace(/\/+$/, "").replace(/\/[^/]+$/, "")}/${name}`;
}

/** Of a short file; `null` when there is none. */
function readText(path: string): string | null {
	const f = new File(path, "read");
	if (!f.isopen) return null;
	const text = f.readstring(64);
	f.close();
	return text;
}

function writeText(path: string, text: string): void {
	const f = new File(path, "write");
	if (!f.isopen) {
		post(`bridge: could not write ${path}\n`);
		return;
	}
	f.eof = 0;
	f.writestring(text);
	f.close();
}

const infoPath = () => packageFile(".bridge.json");

function messageOf(e: unknown): string {
	return (e instanceof Error && e.message) || String(e);
}

// Answers in the turn that read the body: Max drops a request answered later.
function handleHttp(req: MaxHttpRequest, res: MaxHttpResponse): Promise<void> | undefined {
	const send = (status: number, body: BridgeReply<BridgeCommand>) => {
		res.writeHead(status, { "content-type": "application/json" });
		res.end(JSON.stringify(body));
	};
	// Read for every request: the server may make the token after the bridge started, or anew.
	const token = readText(packageFile(".bridge-token"));
	const refused = refusal(req.method, req.url, req.headers["x-bridge-token"], token);
	if (refused) {
		send(refused.status, { ok: false, error: refused.error });
		return undefined;
	}
	return req.text().then((text) => {
		const cmd = parseCommand(text);
		if (cmd.ok) send(200, execute(cmd.type, cmd.params));
		else send(400, cmd);
	});
}

function listenHttp(http: MaxHttp, port: number, attemptsLeft: number): void {
	const server = http.createServer(handleHttp);
	let settled = false;
	const retry = (why: string) => {
		if (settled) return;
		settled = true;
		closeServer(server);
		if (attemptsLeft > 1) listenHttp(http, port + 1, attemptsLeft - 1);
		else post(`bridge: HTTP server failed: ${why}\n`);
	};
	server.on("error", (e) => {
		if (!server.listening) retry(messageOf(e));
		else post(`bridge: HTTP error: ${messageOf(e)}\n`);
	});
	try {
		server.listen(port, "127.0.0.1", () => {
			if (settled) return;
			settled = true;
			shared.server = server;
			shared.serving = BRIDGE_ID;
			const info: BridgeInfo = { port, version: BRIDGE_VERSION };
			own = { server, info: JSON.stringify(info) };
			writeText(infoPath(), own.info);
			post(`bridge: HTTP on 127.0.0.1:${port}\n`);
		});
	} catch (e) {
		retry(String(e));
	}
}

function closeServer(server: MaxHttpServer | null): void {
	try {
		if (server) server.close();
	} catch {}
}

/** Starts serving, once in the life of the script. Latest bridge wins: whatever was serving is closed. */
export function startHttp(): void {
	if (started) return;
	started = true;
	closeServer(shared.server ?? null);
	shared.server = null;
	shared.serving = null;
	let http: MaxHttp;
	try {
		// biome-ignore lint/style/useNodejsImportProtocol: Max's v8 knows "http", not "node:http"
		http = require("http");
	} catch (e) {
		post(`bridge: HTTP transport needs Max 9.2+ (${e})\n`);
		return;
	}
	listenHttp(http, FIRST_PORT, PORT_ATTEMPTS);
}

/**
 * Stops serving, and takes the port out of .bridge.json, so that the MCP
 * server sends no token to whatever listens there next — unless the file is not
 * this bridge's any more: a newer one serves, in this Max or in another.
 */
export function stopHttp(): void {
	if (!own) return;
	closeServer(own.server);
	if (shared.serving === BRIDGE_ID) {
		shared.server = null;
		shared.serving = null;
		if (readText(infoPath()) === own.info) writeText(infoPath(), "null");
	}
	own = null;
}
