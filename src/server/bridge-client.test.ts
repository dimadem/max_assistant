import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BridgeReply } from "../shared/bridge-contract.ts";
import { callBridge } from "./bridge-client.ts";
import { serveFakeBridge } from "./fake-bridge.ts";

const errorOf = (r: BridgeReply<"get_context">): string | null => (r.ok ? null : r.error);

// Fake bridge: answers every command with its type.
const bridge = serveFakeBridge((body) => ({ ok: true, echo: JSON.parse(body).type }));
const dir = mkdtempSync(join(tmpdir(), "bridge-"));
const infoPath = join(dir, ".bridge.json");
writeFileSync(infoPath, JSON.stringify(bridge.info));
afterAll(() => bridge.stop());

test("round-trips a command through HTTP and the fake bridge", async () => {
	const reply: unknown = await callBridge(infoPath, "get_context", {});
	expect(reply).toEqual({ ok: true, echo: "get_context" });
});

test("reports Max not running when the info file is missing", async () => {
	expect(errorOf(await callBridge(join(dir, "missing.json"), "get_context", {}))).toContain("not running");
});
