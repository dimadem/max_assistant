/**
 * HTTP transport (Max 9.2+). With the `http` argument the script serves
 * POST 127.0.0.1:<port>/command itself — header x-bridge-token, body
 * { type, ...params } — and writes <package>/.bridge.json { port, version }.
 * The token is in <package>/.bridge-token, made by the MCP server.
 * The server handle lives in the shared Global so a script reload (autowatch)
 * can close the previous one instead of leaking its port.
 */

import { BRIDGE_VERSION, type BridgeCommand, type BridgeInfo, type BridgeReply } from "../shared/bridge-contract.ts";
import { execute } from "./commands.ts";
import { parseCommand, refusal } from "./request.ts";
import { shared } from "./shared.ts";

const FIRST_PORT = 7474;
const PORT_ATTEMPTS = 20;
let ownServer: MaxHttpServer | null = null; // the server this instance started (shared.server may be a newer one)

// <package>/javascript/max_assistant.bridge.js → <package>
function projectRoot(): string {
	const f = new File("max_assistant.bridge.js", "read");
	const folder = f.foldername;
	f.close();
	return folder.replace(/\/+$/, "").replace(/\/[^/]+$/, "");
}

// Read for every request: the server may make the file after the bridge started, or anew.
function readToken(): string | null {
	const f = new File(`${projectRoot()}/.bridge-token`, "read");
	if (!f.isopen) return null;
	const token = f.readstring(64);
	f.close();
	return token;
}

function writeBridgeInfo(info: BridgeInfo): void {
	const path = `${projectRoot()}/.bridge.json`;
	const f = new File(path, "write");
	if (!f.isopen) {
		post(`bridge: could not write ${path}\n`);
		return;
	}
	f.eof = 0;
	f.writestring(JSON.stringify(info));
	f.close();
	post(`bridge: HTTP on 127.0.0.1:${info.port}, info → ${path}\n`);
}

function messageOf(e: unknown): string {
	return (e instanceof Error && e.message) || String(e);
}

// Answers in the turn that read the body: Max drops a request answered later.
function handleHttp(req: MaxHttpRequest, res: MaxHttpResponse): Promise<void> | undefined {
	const send = (status: number, body: BridgeReply<BridgeCommand>) => {
		res.writeHead(status, { "content-type": "application/json" });
		res.end(JSON.stringify(body));
	};
	const refused = refusal(req.method, req.url, req.headers["x-bridge-token"], readToken());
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
			ownServer = server;
			shared.server = server;
			writeBridgeInfo({ port, version: BRIDGE_VERSION });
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

// Latest bridge wins: a (re)loading instance replaces whatever was serving.
export function startHttp(): void {
	closeServer(shared.server ?? null);
	shared.server = null;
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

// A freed instance closes only its own server — never a newer instance's.
export function stopOwnHttp(): void {
	closeServer(ownServer);
	if (shared.server === ownServer) shared.server = null;
	ownServer = null;
}
