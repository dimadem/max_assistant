/**
 * Contract between the MCP server and [v8 bridge.js]. bridge.js is plain JS,
 * so this file is the source of truth: keep its `queries` / `mutations` in
 * sync with `BridgeCommands`.
 *
 * Every field is always present on the wire — absent values are `null`.
 */

import type { Connection, PatchContext } from "../patch.ts";

export interface BridgeInfo {
	port: number;
	token: string;
}

export type Atom = string | number;
export type BoxKind = "object" | "message" | "comment";

/** A box ready for v8: tokenised atoms + the original text (shown for message boxes). */
export interface BoxSpec {
	box: BoxKind;
	atoms: Atom[];
	text: string;
}

type Empty = Record<string, never>;

/** Every mutation answers with a fresh snapshot of the patch it edited. */
interface Edited {
	context: PatchContext;
}

export interface BridgeCommands {
	get_context: { params: Empty; result: { context: PatchContext; note: string | null } };
	create_object: {
		params: BoxSpec & { x: number; y: number; varname: string | null };
		result: Edited & { id: string; maxclass: string };
	};
	connect_objects: { params: Connection; result: Edited };
	disconnect_objects: { params: Connection; result: Edited };
	delete_object: { params: { id: string }; result: Edited };
	/** Succeeds even when some items fail: those are listed in `errors`. */
	create_fragment: {
		params: { objects: (BoxSpec & { name: string; x: number; y: number })[]; connections: Connection[] };
		result: Edited & { objects: { name: string; id: string }[]; connected: number; errors: string[] };
	};
}
export type BridgeCommand = keyof BridgeCommands;
export type BridgeMutation = Exclude<BridgeCommand, "get_context">;

/** `ok: false` means the command did not run (or was refused); nothing else is sent. */
export type BridgeReply<K extends BridgeCommand> =
	| ({ ok: true } & BridgeCommands[K]["result"])
	| { ok: false; error: string };
