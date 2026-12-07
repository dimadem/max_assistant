import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callBridge } from "../server/bridge-client.ts";
import type { BridgeReply } from "../shared/bridge-contract.ts";
import { createBridgeServer } from "./bridge-server.ts";

const errorOf = (r: BridgeReply<"get_context">): string | null => (r.ok ? null : r.error);

// Fake Max: echoes the command back as a bridgeResult on the next tick.
const bridge = createBridgeServer((json) => {
	const cmd = JSON.parse(json);
	if (cmd.type === "silent") return; // never answers → timeout
	setTimeout(() => bridge.handleResult(JSON.stringify({ requestId: cmd.requestId, ok: true, echo: cmd.type })), 1);
}, 200);
const info = await bridge.listen(17474, 20);
const dir = mkdtempSync(join(tmpdir(), "bridge-"));
const infoPath = join(dir, ".bridge.json");
writeFileSync(infoPath, JSON.stringify(info));
afterAll(() => bridge.close());

test("round-trips a command through HTTP and the fake Max", async () => {
	expect(await callBridge(infoPath, "get_context", {})).toEqual({ ok: true, echo: "get_context" } as never);
});

test("times out when Max never answers", async () => {
	expect(errorOf(await callBridge(infoPath, "silent" as "get_context", {}))).toContain("did not answer");
});

test("rejects a wrong token", async () => {
	const bad = join(dir, "bad.json");
	writeFileSync(bad, JSON.stringify({ ...info, token: "nope" }));
	expect(errorOf(await callBridge(bad, "get_context", {}))).toBe("bad token");
});

test("reports Max not running when the info file is missing", async () => {
	expect(errorOf(await callBridge(join(dir, "missing.json"), "get_context", {}))).toContain("not running");
});

test("falls back to the next port when busy", async () => {
	const other = createBridgeServer(() => {}, 200);
	const second = await other.listen(info.port, 20);
	expect(second.port).toBeGreaterThan(info.port); // the very next one may be taken by another app
	other.close();
});
