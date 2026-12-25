/**
 * MCP-server side of the bridge: finds the running Max assistant by its
 * `.bridge.json` and POSTs a command to it, if it is of this version.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	BRIDGE_VERSION,
	type BridgeCommand,
	type BridgeCommands,
	type BridgeFailure,
	type BridgeReply,
} from "../shared/bridge-contract.ts";
import { bridgeToken } from "./bridge-token.ts";

/** The bridge as the tools see it. */
export interface Bridge {
	call<K extends BridgeCommand>(type: K, params: BridgeCommands[K]["params"]): Promise<BridgeReply<K>>;
}

const NOT_RUNNING =
	"The Max bridge is not running. In Max, open Extras > Max Assistant Bridge. If the Extras menu has no such entry, the bridge is not installed: the tool install_bridge does it, once the user agrees.";
const MAY_HAVE_RUN = "The command may have run all the same: read the patch before you repeat it.";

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
	return `Nothing was sent to Max: the Max bridge (version ${bridge ?? "unknown"}) is older than this MCP server (version ${BRIDGE_VERSION}). Update the Max Assistant package with the tool install_bridge, once the user agrees, then in Max close Extras > Max Assistant Bridge and open it again.`;
}

const failure = (error: string): BridgeFailure => ({ ok: false, error });

/** Whether nobody listened at the port. Node says so in the cause of the error, Bun in the error. */
function isRefused(error: unknown): boolean {
	if (!(error instanceof Error)) return false;
	if ("code" in error && (error.code === "ECONNREFUSED" || error.code === "ConnectionRefused")) return true;
	return isRefused(error.cause);
}

function lostAnswer(error: unknown, answerMs: number): string {
	if (isRefused(error)) return NOT_RUNNING;
	if (error instanceof Error && error.name === "TimeoutError")
		return `The Max bridge did not answer within ${answerMs / 1000} s: Max may be busy, or showing a dialog. ${MAY_HAVE_RUN}`;
	return `The connection to the Max bridge broke before the answer was there. ${MAY_HAVE_RUN}`;
}

/** The bridge that writes the file `infoPath` (.bridge.json), read anew for every command; `answerMs`: how long to wait for an answer. */
export function createBridge(infoPath: string, answerMs: number): Bridge {
	return {
		async call(type, params) {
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
					signal: AbortSignal.timeout(answerMs),
				});
				return JSON.parse(await res.text());
			} catch (e) {
				return failure(lostAnswer(e, answerMs));
			}
		},
	};
}
