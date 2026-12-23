/**
 * Test-only: the MCP server as a client has it — a process of its own, JSON-RPC
 * over stdio — in either protocol revision: 2025-11-25 opens with a handshake,
 * in 2026-07-28 every request says who sends it.
 */

import { join } from "node:path";

export const REVISIONS = ["2025-11-25", "2026-07-28"] as const;

const CLIENT = { name: "test", version: "0" };
const ENVELOPE = {
	"io.modelcontextprotocol/protocolVersion": "2026-07-28",
	"io.modelcontextprotocol/clientInfo": CLIENT,
	"io.modelcontextprotocol/clientCapabilities": {},
};

export async function startServer(infoPath: string, revision: (typeof REVISIONS)[number]) {
	const server = Bun.spawn(["bun", join(import.meta.dir, "mcp-server.ts")], {
		stdin: "pipe",
		stdout: "pipe",
		stderr: "inherit",
		env: { ...process.env, MAX_BRIDGE_INFO: infoPath, MAX_ALLOW_SCRIPTS: "" },
	});
	const lines = server.stdout.pipeThrough(new TextDecoderStream()).getReader();
	let buffered = "";
	let nextId = 1;

	const send = (message: object): void => {
		server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
	};

	/** One request → the response with the same id: `{ result }` or `{ error }`. */
	const request = async (method: string, params: object) => {
		const id = nextId++;
		send({ id, method, params: revision === "2026-07-28" ? { ...params, _meta: ENVELOPE } : params });
		for (;;) {
			const end = buffered.indexOf("\n");
			if (end < 0) {
				const { value, done } = await lines.read();
				if (done) throw new Error("the MCP server closed its output");
				buffered += value;
				continue;
			}
			const message = JSON.parse(buffered.slice(0, end));
			buffered = buffered.slice(end + 1);
			if (message.id === id) return message;
		}
	};

	/** A tool call → the text of its result. */
	const call = async (name: string, args: object): Promise<{ isError: boolean; text: string }> => {
		const { result } = await request("tools/call", { name, arguments: args });
		return { isError: result.isError ?? false, text: result.content[0]?.text ?? "" };
	};

	if (revision === "2025-11-25") {
		await request("initialize", { protocolVersion: revision, capabilities: {}, clientInfo: CLIENT });
		send({ method: "notifications/initialized" });
	}
	return { request, call, stop: () => server.kill() };
}
