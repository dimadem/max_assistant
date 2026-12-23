/**
 * Start the built server under the `node` on PATH, as clients do, and ask it
 * for its tools: the tests run it under Bun, which has more than Node has.
 * CI does this with the oldest Node the server supports.
 *
 * Run: `bun run check:node` after `bun run build:mcp`.
 */

import { execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fail, readRelease, SERVER } from "./release.ts";

const LIMIT_MS = 10_000;

// `bun run` puts itself on PATH as `node` when there is no Node.
const node = execFileSync("node", ["-p", "process.versions.bun ? 'Bun' : process.version"], {
	encoding: "utf-8",
}).trim();
if (node === "Bun") fail("there is no Node on PATH");

const server = spawn("node", [SERVER], { stdio: ["pipe", "pipe", "inherit"], timeout: LIMIT_MS });
const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
const send = (message: object) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

async function request(id: number, method: string, params: object) {
	send({ id, method, params });
	const { value, done } = await lines.next();
	if (done) fail(`${SERVER} ended under Node ${node}, or did not answer ${method} within ${LIMIT_MS / 1000} s`);
	const { result } = JSON.parse(value);
	if (!result) fail(`${method} under Node ${node}: ${value}`);
	return result;
}

const { serverInfo } = await request(1, "initialize", {
	protocolVersion: "2025-11-25",
	capabilities: {},
	clientInfo: { name: "check-node", version: "0" },
});
const { version } = readRelease();
if (serverInfo.version !== version)
	fail(`${SERVER} is of version ${serverInfo.version}, not ${version}: build it anew`);
send({ method: "notifications/initialized" });
const { tools } = await request(2, "tools/list", {});
if (tools.length === 0) fail(`the server has no tools under Node ${node}`);
server.kill();
console.log(`${SERVER} runs under Node ${node}: ${tools.length} tools`);
