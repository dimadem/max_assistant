import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRIDGE_VERSION } from "../shared/bridge-contract.ts";
import { callBridge, callBridgeFor } from "./bridge-client.ts";
import { serveFakeBridge } from "./fake-bridge.ts";

const dir = mkdtempSync(join(tmpdir(), "bridge-"));
const infoPath = join(dir, ".bridge.json");
const tokenPath = join(dir, ".bridge-token");
let commands = 0;
// Fake bridge: answers every command with its type.
const bridge = serveFakeBridge(infoPath, (body) => {
	commands++;
	return { ok: true, echo: JSON.parse(body).type };
});
const { port } = bridge.info;
afterAll(() => bridge.stop());

/** The error of a command sent with this text in .bridge.json. */
async function errorWith(info: string): Promise<string | null> {
	writeFileSync(infoPath, info);
	const reply = await callBridge(infoPath, "get_context", {});
	return reply.ok ? null : reply.error;
}

beforeEach(() => {
	writeFileSync(infoPath, JSON.stringify(bridge.info));
	rmSync(tokenPath, { force: true });
	commands = 0;
});

test("round-trips a command through HTTP and the fake bridge, with the token it makes", async () => {
	const reply: unknown = await callBridge(infoPath, "get_context", {});
	expect(reply).toEqual({ ok: true, echo: "get_context" });
	expect(existsSync(tokenPath)).toBe(true);
});

test("reports Max not running when the info file is missing, is not a bridge's, or nobody answers", async () => {
	const missing = await callBridge(join(dir, "missing.json"), "get_context", {});
	expect(missing).toMatchObject({ ok: false, error: expect.stringContaining("not running") });
	for (const info of ["", "{", "null", "7", "[]", "{}", '{"port":"7474","version":41}'])
		expect(await errorWith(info)).toContain("not running");
	const gone = serveFakeBridge(infoPath, () => ({ ok: true }));
	gone.stop();
	expect(await errorWith(JSON.stringify(gone.info))).toContain("not running");
	expect(commands).toBe(0);
});

test("a bridge that does not answer in time: the command may have run", async () => {
	const silent = serveFakeBridge(infoPath, () => new Promise(() => {}));
	const reply = await callBridgeFor(50, infoPath, "get_context", {});
	silent.stop();
	expect(reply).toEqual({
		ok: false,
		error:
			"The Max bridge did not answer within 0.05 s: Max may be busy, or showing a dialog. The command may have run all the same: read the patch before you repeat it.",
	});
});

test("a connection that breaks before the answer, or in the middle of it: the command may have run", async () => {
	for (const answer of ["", 'HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\n{"ok"']) {
		const breaking = createServer((socket) => socket.once("data", () => socket.end(answer)));
		await new Promise<void>((resolve) => breaking.listen(0, "127.0.0.1", resolve));
		const address = breaking.address();
		if (address === null || typeof address === "string") throw new Error("no port");
		const error = await errorWith(JSON.stringify({ port: address.port, version: BRIDGE_VERSION }));
		breaking.close();
		expect(error).toStartWith("The connection to the Max bridge broke before the answer was there. The command may");
	}
});

test("an older bridge gets no command: the package is to be updated", async () => {
	const error = await errorWith(JSON.stringify({ port, version: BRIDGE_VERSION - 1 }));
	expect(error).toContain(`the Max bridge (version ${BRIDGE_VERSION - 1}) is older`);
	expect(error).toContain("Update the Max Assistant package");
	expect(error).toContain("close Extras > Max Assistant Bridge and open it again");
	expect(commands).toBe(0);
});

test("a .bridge.json without a version number is an older bridge's", async () => {
	for (const info of [
		{ port, token: "t" },
		{ port, version: `${BRIDGE_VERSION}` },
	])
		expect(await errorWith(JSON.stringify(info))).toContain("the Max bridge (version unknown) is older");
	expect(commands).toBe(0);
});

test("a newer bridge gets no command: the server is to be updated and restarted", async () => {
	const error = await errorWith(JSON.stringify({ port, version: BRIDGE_VERSION + 1 }));
	expect(error).toContain(`this MCP server (version ${BRIDGE_VERSION}) is older`);
	expect(error).toContain("Update the MCP server and restart it");
	expect(commands).toBe(0);
});

test("without a readable token nothing is sent, and the error says why", async () => {
	writeFileSync(tokenPath, "not a token");
	expect(await errorWith(JSON.stringify(bridge.info))).toContain(`${tokenPath} holds no token`);
	expect(commands).toBe(0);
});
