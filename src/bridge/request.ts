/**
 * What a transport accepts before a command runs: the HTTP request it came
 * in, and the JSON `{ type, ...params }` both transports carry. No Max API here.
 */

import type { BridgeCommand, BridgeCommands, BridgeFailure } from "../shared/bridge-contract.ts";

/** The params of any command */
export type Params = BridgeCommands[BridgeCommand]["params"];

type Parsed =
	| {
			ok: true;
			type: string;
			/** Set by [node.script] to find the reply of its request; `null` over HTTP */
			requestId: string | null;
			params: Params;
	  }
	| BridgeFailure;

/** Why an HTTP request is not a command for this bridge, or `null` when it is one: POST /command with the token. */
export function refusal(
	method: string,
	url: string,
	sentToken: unknown,
	token: string,
): { status: number; error: string } | null {
	if (method !== "POST" || url !== "/command") return { status: 404, error: "not found" };
	if (sentToken !== token) return { status: 403, error: "bad token" };
	return null;
}

/**
 * Only `type` is checked. The params are taken as the contract types them: the
 * senders are compiled against the same contract, and the bridge takes their
 * word as callBridge takes the reply's.
 */
export function parseCommand(text: string): Parsed {
	let type: unknown;
	let requestId: unknown;
	let params: Params;
	try {
		({ type, requestId, ...params } = JSON.parse(text) ?? {});
	} catch {
		return { ok: false, error: "invalid JSON" };
	}
	if (typeof type !== "string") return { ok: false, error: "missing type" };
	return { ok: true, type, requestId: typeof requestId === "string" ? requestId : null, params };
}
