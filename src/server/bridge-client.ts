/**
 * MCP-server side of the bridge: find the running Max assistant via
 * `<root>/.bridge.json` and POST a command to it, if it is of this version.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	BRIDGE_VERSION,
	type BridgeCommand,
	type BridgeCommands,
	type BridgeFailure,
	type BridgeReply,
} from "../shared/bridge-contract.ts";
import { packageRoot } from "../shared/package-root.ts";
import { bridgeToken } from "./bridge-token.ts";

// Built: <root>/code/mcp-server.js. Run from source: <root>/src/server/bridge-client.ts.
const PROJECT_ROOT = packageRoot(dirname(fileURLToPath(import.meta.url)));
// Overridable for tests so they never touch the live bridge file.
export const BRIDGE_INFO = process.env["MAX_BRIDGE_INFO"] ?? join(PROJECT_ROOT, ".bridge.json");

const NOT_RUNNING = "The Max bridge is not running. In Max, open Extras > Max Assistant Bridge.";

// A bridge without the abstraction around it has no console tap and no meters.
export const bareBridge = (cannot: string) =>
	`This bridge can't ${cannot}: it is a bare [v8 max_assistant.bridge.js]. Use the [max_assistant.bridge] abstraction instead (Extras > Max Assistant Bridge, or [max_assistant.bridge http] in the patch).`;

/** .bridge.json; `null` when there is none or it is not a bridge's. `version` is `null` in that of a bridge before 41. */
function readInfo(path: string): { port: number; version: number | null } | null {
	try {
		const info: unknown = JSON.parse(readFileSync(path, "utf-8"));
		if (typeof info !== "object" || info === null) return null;
		if (!("port" in info) || typeof info.port !== "number") return null;
		return { port: info.port, version: "version" in info && typeof info.version === "number" ? info.version : null };
	} catch {
		return null;
	}
}

/** Which side is older and what to do about it; `null` when both have the same version. */
function versionMismatch(bridge: number | null): string | null {
	if (bridge === BRIDGE_VERSION) return null;
	if (bridge !== null && bridge > BRIDGE_VERSION)
		return `Nothing was sent to Max: this MCP server (version ${BRIDGE_VERSION}) is older than the Max bridge (version ${bridge}). Update the MCP server and restart it (restart the session of the MCP client).`;
	return `Nothing was sent to Max: the Max bridge (version ${bridge ?? "unknown"}) is older than this MCP server (version ${BRIDGE_VERSION}). Update the Max Assistant package, then in Max close Extras > Max Assistant Bridge and open it again.`;
}

const failure = (error: string): BridgeFailure => ({ ok: false, error });

export async function callBridge<K extends BridgeCommand>(
	infoPath: string,
	type: K,
	params: BridgeCommands[K]["params"],
): Promise<BridgeReply<K>> {
	const info = readInfo(infoPath);
	if (info === null) return failure(NOT_RUNNING);
	const mismatch = versionMismatch(info.version);
	if (mismatch !== null) return failure(mismatch);
	let token: string;
	try {
		token = await bridgeToken(join(dirname(infoPath), ".bridge-token"));
	} catch (e) {
		return failure(`Nothing was sent to Max: no bridge token. ${e}`);
	}
	try {
		const res = await fetch(`http://127.0.0.1:${info.port}/command`, {
			method: "POST",
			headers: { "content-type": "application/json", "x-bridge-token": token },
			body: JSON.stringify({ type, ...params }),
		});
		const reply: BridgeReply<K> = await res.json();
		return reply;
	} catch {
		return failure(NOT_RUNNING);
	}
}
