/**
 * Contract between the MCP server and [v8 max_assistant.bridge.js]: both are
 * compiled against it (the bridge's command table in src/bridge/commands.ts).
 *
 * Every field is always present on the wire — absent values are `null`.
 * Paths are written the way Max gives them ("Macintosh HD:/Users/…"): the
 * server translates (src/server/project-files.ts).
 */

import type { Connection, PatchContext } from "./patch.ts";

/**
 * Version of the bridge and of this contract. The bridge writes it to
 * .bridge.json; the server sends nothing to a bridge of another version.
 */
export const BRIDGE_VERSION = 42;

/** What the bridge writes to .bridge.json. */
export interface BridgeInfo {
	port: number;
	version: number;
}

export type BoxKind = "object" | "message" | "comment";

export interface BoxSpec {
	box: BoxKind;
	/** What a user would type into the box, for Max to read */
	text: string;
}

/** A box to create. */
interface NewBox extends BoxSpec {
	/** What `connections` call it, and its id, with a number added when that is taken; `null`: named after the kind of box */
	name: string | null;
	/** `null`: placed by signal flow, below what is on the level */
	x: number | null;
	y: number | null;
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

/** A box that was not created: the `name` it was to have, and why. */
export interface FailedObject {
	name: string | null;
	error: string;
}

/** A patchcord that was not made, as it was asked for, and why. */
interface FailedConnection extends Connection {
	error: string;
}

interface Failures {
	objects: FailedObject[];
	connections: FailedConnection[];
}

/** An open top-level patcher window the bridge could edit. */
interface OpenPatch {
	/** Window title, as in `PatchContext.patch` */
	title: string;
	/** Its file; `null` when it was never saved */
	path: string | null;
	/** Edits currently go to this one */
	target: boolean;
}

/** A patcher file. */
interface PatcherFile {
	path: string;
	/** Max has edits of it that are not in the file, or does not say that it has none */
	unsaved: boolean;
}

/**
 * The script of a box, by what the box itself says: the bridge cannot tell
 * which file on disk that is (the server can), and the same name in two
 * patcher files may stand for two files.
 */
export interface ScriptRef {
	/** The file, as the box names it: "dmx.js" */
	file: string;
	/** The patcher file the box is in; `null` in a patch that was never saved */
	patcher: string | null;
}

/** A box that runs a script file. */
export interface ScriptBox extends ScriptRef {
	/** js, v8, jsui, v8ui or node.script */
	object: string;
	/** Where Max finds a file of that name from the bridge's own patcher: a hint, not what the box has loaded */
	found: string | null;
	/** Is the process of a node.script running; `null` for the other objects */
	running: boolean | null;
}

/** No params: nothing may be passed. */
type Empty = Record<string, never>;
/** No result: the reply is `ok` alone. */
type Nothing = Record<never, never>;

/** A fresh snapshot of the level a command edited or arrived at. */
interface Snapshot {
	context: PatchContext;
}

/**
 * Commands on a level — get_context, those that edit, open_ and close_subpatcher —
 * act on the one the caller saw. When that subpatcher is gone, or another patch
 * is the target now, one of them fails and does nothing; the level is then the
 * top of the target.
 */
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
	/** With Max in front, every patch window. In the background, those known from before that are still open, the one the bridge opened, and all behind any of these or behind the bridge's own window. */
	list_patches: { params: Empty; result: { patches: OpenPatch[] } };
	/** Lock edits to one open patch: the one of the file `path`, or with `path` null the one titled `title`. Both `null`: go back to following the focused window. */
	select_patch: { params: { title: string | null; path: string | null }; result: { patches: OpenPatch[] } };
	/**
	 * The files of the whole target patch, whatever level the location is at:
	 * the patcher files loaded inside it, each once, and the script boxes. A
	 * file loaded several times is listed with the scripts of one instance.
	 */
	get_files: {
		params: Empty;
		result: {
			patch: { title: string; path: string | null; unsaved: boolean };
			patchers: PatcherFile[];
			scripts: ScriptBox[];
		};
	};
	/**
	 * Asks Max to open a patcher file, and locks edits to it: until its window
	 * shows up in list_patches, commands on the target are refused.
	 */
	open_patch: { params: { path: string }; result: Nothing };
	/**
	 * Asks Max to write the target patch to its file `path`. Refused for a patch that was never saved.
	 * `asked` is false when it has no unsaved edits: the file, perhaps changed on disk, is left alone, and the caller has no write to wait for.
	 */
	save_patch: { params: Empty; result: { path: string; asked: boolean } };
	/**
	 * Asks Max to close the target patch, to open it again from its file `path`:
	 * refused when that would lose something (edits not saved in the patch or in
	 * a file inside it, a patch without a file) or close the bridge. Once it has
	 * closed, list_patches no longer has it. It stays the target: commands on it
	 * are refused until it is open again or another patch is chosen.
	 */
	close_patch: { params: Empty; result: { path: string } };
	/** The node.script boxes of these scripts in the target patch, at any depth and in every instance: how many, and how many have a running process. */
	get_running: { params: { scripts: ScriptRef[] }; result: { boxes: number; running: number } };
	/** Tells the boxes get_running counts to stop or start their process, whatever `running` says. It does so a moment later: get_running then shows it. */
	control_script: { params: { scripts: ScriptRef[]; action: "stop" | "start" }; result: { boxes: number } };
	/** Makes the js, v8, jsui and v8ui boxes of these scripts, found the same way, read their file again. `path` is that file on disk, as a POSIX path. */
	compile_script: { params: { scripts: ScriptRef[]; path: string }; result: { boxes: number } };
	/** Go into the subpatcher box `id` of the current level. */
	open_subpatcher: { params: { id: string }; result: Snapshot };
	/** Go up one level. */
	close_subpatcher: { params: Empty; result: Snapshot };
	/** `connections` name a box of `objects`, or one that is there by its id. Succeeds even when some items fail: those are listed in `failed`. */
	create_objects: {
		params: { objects: NewBox[]; connections: Connection[] };
		result: Snapshot & { objects: { name: string | null; id: string }[]; connected: number; failed: Failures };
	};
	connect_objects: { params: Connection; result: Snapshot };
	disconnect_objects: { params: Connection; result: Snapshot };
	delete_object: { params: { id: string }; result: Snapshot };
}
export type BridgeCommand = keyof BridgeCommands;
export type BridgeMutation = "create_objects" | "connect_objects" | "disconnect_objects" | "delete_object";

/** The command did not run (or was refused); nothing else is sent. */
export interface BridgeFailure {
	ok: false;
	error: string;
}

export type BridgeReply<K extends BridgeCommand> = ({ ok: true } & BridgeCommands[K]["result"]) | BridgeFailure;
