/**
 * MCP-server side of the bridge: find the running Max assistant via
 * `<root>/.bridge.json` and POST a command to it.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BridgeCommand, BridgeCommands, BridgeInfo, BridgeReply } from "../shared/bridge-contract.ts";
import { packageRoot } from "../shared/package-root.ts";

// Built: <root>/code/mcp-server.js. Run from source: <root>/src/server/bridge-client.ts.
const PROJECT_ROOT = packageRoot(dirname(fileURLToPath(import.meta.url)));
// Overridable for tests so they never touch the live bridge file.
export const BRIDGE_INFO = process.env["MAX_BRIDGE_INFO"] ?? join(PROJECT_ROOT, ".bridge.json");

const NOT_RUNNING =
	"The Max bridge is not running. In Max, open Extras > Max Assistant Bridge (or Max Assistant Chat).";

// A bridge without the abstraction around it has no console tap and no meters.
export const bareBridge = (cannot: string) =>
	`This bridge can't ${cannot}: it is a bare [v8 max_assistant.bridge.js]. Use the [max_assistant.bridge] abstraction instead (Extras > Max Assistant Bridge / Chat, or [max_assistant.bridge http] in the patch).`;

export async function callBridge<K extends BridgeCommand>(
	infoPath: string,
	type: K,
	params: BridgeCommands[K]["params"],
): Promise<BridgeReply<K>> {
	try {
		const info: BridgeInfo = JSON.parse(readFileSync(infoPath, "utf-8"));
		const res = await fetch(`http://127.0.0.1:${info.port}/command`, {
			method: "POST",
			headers: { "content-type": "application/json", "x-bridge-token": info.token },
			body: JSON.stringify({ type, ...params }),
		});
		const reply: BridgeReply<K> = await res.json();
		return reply;
	} catch {
		return { ok: false, error: NOT_RUNNING };
	}
}
