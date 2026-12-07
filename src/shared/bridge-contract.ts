/**
 * Contract between the MCP server and [v8 max_assistant.bridge.js]: both are
 * compiled against it (the bridge's command table in src/bridge/commands.ts).
 *
 * Every field is always present on the wire — absent values are `null`.
 */

import type { Connection, PatchContext } from "./patch.ts";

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

/** One line of the Max console. `message` covers warnings and plain posts: [console] only documents how to tell errors apart. */
export interface ConsoleEntry {
	/** Position in the bridge's console log; grows by one per line */
	seq: number;
	kind: "error" | "message";
	/** Name of the object that printed the line */
	source: string;
	text: string;
}

/** Level of one audio output channel, as linear amplitudes (1 = full scale). */
export interface AudioLevel {
	/** Largest absolute sample value */
	peak: number;
	rms: number;
}

/** A fragment object that was not created: its local `name` and why. */
export interface FailedObject {
	name: string;
	error: string;
}

/** A fragment patchcord that was not made, as it was asked for, and why. */
interface FailedConnection extends Connection {
	error: string;
}

export interface FragmentFailures {
	objects: FailedObject[];
	connections: FailedConnection[];
}

/** An open top-level patcher window the bridge could edit. */
interface OpenPatch {
	/** Window title, as in `PatchContext.patch` */
	title: string;
	/** Edits currently go to this one */
	target: boolean;
}

/** No params: nothing may be passed. */
type Empty = Record<string, never>;
/** No result: the reply is `ok` alone. */
type Nothing = Record<never, never>;

/** A fresh snapshot of the level a command edited or arrived at. */
interface Snapshot {
	context: PatchContext;
}

export interface BridgeCommands {
	get_context: { params: Empty; result: { context: PatchContext; note: string | null } };
	/**
	 * Console lines with `seq > after`; `next` is the `after` of the following
	 * call (the caller owns the cursor). `capturing` is false when no [console]
	 * feeds the [v8], i.e. it is used without the max_assistant.bridge abstraction.
	 */
	get_console: { params: { after: number }; result: { entries: ConsoleEntry[]; next: number; capturing: boolean } };
	/**
	 * Reads the meters on channels 1 and 2 of the audio driver's output and
	 * starts the next reading. The bridge cannot answer later, so a measurement
	 * is two calls `seconds` apart: the first starts it, the second reads it.
	 * `peak` is the largest sample since the previous call; `rms` covers the
	 * last `seconds` of the result: the time the previous call asked for (the
	 * bridge keeps it within 0.2–5 s and within the 480000 samples the meter
	 * holds). `seconds` is 0, and the levels too, when there is no such reading:
	 * no previous call, one less than that time ago, or audio was switched in
	 * between. `dsp` false: audio is off, nothing is read or started. `metering`
	 * is false when no meters feed the [v8] (used without the abstraction); then
	 * `dsp` is false too. Never turns audio on.
	 */
	measure_audio: {
		params: { seconds: number };
		result: { metering: boolean; dsp: boolean; seconds: number; channels: [AudioLevel, AudioLevel] };
	};
	/** Is Max's audio on, as [dspstate~] last reported it. `metering` as in measure_audio. */
	get_audio: { params: Empty; result: { metering: boolean; dsp: boolean } };
	/** Asks Max to turn audio on or off. Max does it about 0.1 s later: get_audio then shows the state reached. */
	set_audio: { params: { on: boolean }; result: Nothing };
	/** Patches seen while Max was last in front (see the bridge script), and the one the bridge opened. */
	list_patches: { params: Empty; result: { patches: OpenPatch[] } };
	/** Lock edits to the patch with this title; `null` goes back to following the focused window. */
	select_patch: { params: { title: string | null }; result: { patches: OpenPatch[] } };
	/** Go into the subpatcher box `id` of the current level. */
	open_subpatcher: { params: { id: string }; result: Snapshot };
	/** Go up one level. */
	close_subpatcher: { params: Empty; result: Snapshot };
	create_object: {
		params: BoxSpec & { x: number; y: number; varname: string | null };
		result: Snapshot & { id: string; maxclass: string };
	};
	connect_objects: { params: Connection; result: Snapshot };
	disconnect_objects: { params: Connection; result: Snapshot };
	delete_object: { params: { id: string }; result: Snapshot };
	/** Succeeds even when some items fail: those are listed in `failed`. */
	create_fragment: {
		params: { objects: (BoxSpec & { name: string; x: number; y: number })[]; connections: Connection[] };
		result: Snapshot & { objects: { name: string; id: string }[]; connected: number; failed: FragmentFailures };
	};
}
export type BridgeCommand = keyof BridgeCommands;
export type BridgeMutation =
	| "create_object"
	| "connect_objects"
	| "disconnect_objects"
	| "delete_object"
	| "create_fragment";

/** The command did not run (or was refused); nothing else is sent. */
export interface BridgeFailure {
	ok: false;
	error: string;
}

export type BridgeReply<K extends BridgeCommand> = ({ ok: true } & BridgeCommands[K]["result"]) | BridgeFailure;
