/**
 * Test-only: a client of the MCP server, in either protocol revision:
 * 2025-11-25 opens with a handshake, in 2026-07-28 every request says who sends
 * it.
 */

import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { type CallToolResult, InMemoryTransport, type Transport } from "@modelcontextprotocol/server";
import { StdioServerTransport, serveStdio } from "@modelcontextprotocol/server/stdio";
import type { Bridge } from "./bridge-client.ts";
import { createServer } from "./create-server.ts";

export const REVISIONS = ["2025-11-25", "2026-07-28"] as const;
type Revision = (typeof REVISIONS)[number];

const CLIENT = { name: "test", version: "0" };
const ENVELOPE = {
	"io.modelcontextprotocol/protocolVersion": "2026-07-28",
	"io.modelcontextprotocol/clientInfo": CLIENT,
	"io.modelcontextprotocol/clientCapabilities": {},
};

async function connect(transport: Transport, revision: Revision) {
	const waiting = new Map<unknown, (response: string) => void>();
	let lastId = 0;
	transport.onmessage = (message) => {
		if ("id" in message) waiting.get(message.id)?.(JSON.stringify(message));
	};
	await transport.start();

	/** One request → its response: `{ result }` or `{ error }`. */
	const request = async (method: string, params: object) => {
		const id = ++lastId;
		const response = new Promise<string>((resolve) => waiting.set(id, resolve));
		await transport.send({
			jsonrpc: "2.0",
			id,
			method,
			params: revision === "2026-07-28" ? { ...params, _meta: ENVELOPE } : { ...params },
		});
		return JSON.parse(await response);
	};

	/** A tool call → the text of its result. */
	const call = async (name: string, args: object): Promise<{ isError: boolean; text: string }> => {
		const { result } = await request("tools/call", { name, arguments: args });
		return { isError: result.isError ?? false, text: result.content[0]?.text ?? "" };
	};

	if (revision === "2025-11-25") {
		await request("initialize", { protocolVersion: revision, capabilities: {}, clientInfo: CLIENT });
		await transport.send({ jsonrpc: "2.0", method: "notifications/initialized" });
	}
	return { request, call };
}

/** Folders that are not there: install_bridge finds nothing to copy. */
const NOWHERE = { bundled: "/no such package", maxUser: "/no such Max 9" };

/** The server in the process of the test, over this bridge. */
export async function openServer(bridge: Bridge, revision: Revision) {
	const [client, server] = InMemoryTransport.createLinkedPair();
	serveStdio(() => createServer(bridge, NOWHERE), { transport: server });
	return connect(client, revision);
}

/** The server as a client starts it: a process of its own, over stdio, with the bridge of `infoPath` and its folder as the home folder. */
export async function startServer(infoPath: string, revision: Revision) {
	const server = spawn("bun", [join(import.meta.dir, "mcp-server.ts")], {
		stdio: ["pipe", "pipe", "inherit"],
		env: { ...process.env, MAX_BRIDGE_INFO: infoPath, HOME: dirname(infoPath) },
	});
	const client = await connect(new StdioServerTransport(server.stdout, server.stdin), revision);
	return { ...client, stop: () => server.kill() };
}

const textOf = ({ content }: CallToolResult) => content.map((c) => (c.type === "text" ? c.text : "")).join("");
/** The error of a tool result; `null` when it is none. */
export const failure = (result: CallToolResult) => (result.isError ? textOf(result) : null);
/** The data of a tool result, or its error. */
export const answered = (result: CallToolResult): unknown => failure(result) ?? JSON.parse(textOf(result));
