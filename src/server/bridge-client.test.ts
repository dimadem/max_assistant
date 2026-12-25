import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRIDGE_VERSION } from "../shared/bridge-contract.ts";
import { createBridge } from "./bridge-client.ts";
import { fakeBridge, serveBridge } from "./fake-bridge.ts";

const dir = mkdtempSync(join(tmpdir(), "bridge-"));
const infoPath = join(dir, ".bridge.json");
const tokenPath = join(dir, ".bridge-token");
const max = fakeBridge({ get_audio: () => ({ ok: true, dsp: true }) });
const served = serveBridge(infoPath, max);
const { port } = served.info;
afterAll(() => served.stop());
const bridge = createBridge(infoPath, 1000);

/** The error of a command sent with this text in .bridge.json. */
async function errorWith(info: string): Promise<string | null> {
	writeFileSync(infoPath, info);
	const reply = await bridge.call("get_audio", {});
	return reply.ok ? null : reply.error;
}

beforeEach(() => {
	writeFileSync(infoPath, JSON.stringify(served.info));
	rmSync(tokenPath, { force: true });
	max.seen.length = 0;
});

test("round-trips a command through HTTP and the fake bridge, with the token it makes", async () => {
	expect(await bridge.call("get_audio", {})).toEqual({ ok: true, dsp: true });
	expect(max.seen).toEqual([{ type: "get_audio", params: {} }]);
	expect(existsSync(tokenPath)).toBe(true);
});

test("reports Max not running when the info file is missing, is not a bridge's, or nobody answers", async () => {
	const missing = createBridge(join(dir, "missing.json"), 1000);
	expect(await missing.call("get_audio", {})).toMatchObject({
		ok: false,
		error: expect.stringContaining("not running"),
	});
	for (const info of ["", "{", "null", "7", "[]", "{}", '{"port":"7474","version":41}'])
		expect(await errorWith(info)).toContain("not running");
	const gone = serveBridge(infoPath, max);
	gone.stop();
	expect(await errorWith(JSON.stringify(gone.info))).toContain("not running");
	expect(max.seen).toEqual([]);
});

test("a bridge that does not answer in time: the command may have run", async () => {
	const silent = serveBridge(infoPath, fakeBridge({ get_audio: () => new Promise(() => {}) }));
	const reply = await createBridge(infoPath, 50).call("get_audio", {});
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
	expect(error).toContain("Update the Max Assistant package with the tool install_bridge");
	expect(error).toContain("close Extras > Max Assistant Bridge and open it again");
	expect(max.seen).toEqual([]);
});

test("a .bridge.json without a version number is an older bridge's", async () => {
	for (const info of [
		{ port, token: "t" },
		{ port, version: `${BRIDGE_VERSION}` },
	])
		expect(await errorWith(JSON.stringify(info))).toContain("the Max bridge (version unknown) is older");
	expect(max.seen).toEqual([]);
});

test("a newer bridge gets no command: the server is to be updated and restarted", async () => {
	const error = await errorWith(JSON.stringify({ port, version: BRIDGE_VERSION + 1 }));
	expect(error).toContain(`this MCP server (version ${BRIDGE_VERSION}) is older`);
	expect(error).toContain("Update the MCP server and restart it");
	expect(error).not.toContain("install_bridge");
	expect(max.seen).toEqual([]);
});

test("without a readable token nothing is sent, and the error says why", async () => {
	writeFileSync(tokenPath, "not a token");
	expect(await errorWith(JSON.stringify(served.info))).toContain(`${tokenPath} holds no token`);
	expect(max.seen).toEqual([]);
});
