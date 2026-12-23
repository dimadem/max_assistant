/**
 * Contract between the MCP server and [v8 max_assistant.bridge.js]: both are
 * compiled against it (the bridge's command table in src/bridge/commands.ts).
 *
 * Every field is always present on the wire — absent values are `null`.
 * Paths are written the way Max gives them ("Macintosh HD:/Users/…"): the
 * server translates (src/server/project-files.ts).
 */

import type { Connection, PatchContext, PatchIdentity } from "./patch.ts";

/**
 * Version of the bridge and of this contract. The bridge writes it to
 * .bridge.json; the server sends nothing to a bridge of another version.
 */
export const BRIDGE_VERSION = 44;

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
	/** What `connections` call it. Its id is this with `_` for all but letters (a–z, A–Z), digits and `_`, and a number added when that is taken; `null`: named after the kind of box */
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

/** An open patch the bridge could edit. */
export interface OpenPatch extends PatchIdentity {
	/** Edits currently go to this one */
	target: boolean;
}

/** A patch that has a file. */
interface SavedPatch extends PatchIdentity {
	path: string;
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
 * act on the one the caller saw last: that of the last context it got, or the
 * top of the patch it chose since, with select_patch or open_patch. When the
 * target is another patch now, or that subpatcher is gone, one of them fails and
 * does nothing; after that the level is the top of the target. Two exceptions:
 * get_context, at the top level, goes along to the other patch and shows it; a
 * caller that saw no patch yet is not refused.
 *
 * Without a target they fail and name the open patches. When there is none
 * either, get_context says so in `note`, and an edit opens a new patch.
 */
export interface BridgeCommands {
	get_context: { params: Empty; result: { context: PatchContext; note: string | null } };
	/**
	 * Console lines with `seq > after`; `next` is the `after` of the following
	 * call (the caller owns the cursor). Refused when no [console] feeds the
	 * [v8], i.e. it is used without the max_assistant.bridge abstraction.
	 */
	get_console: { params: { after: number }; result: { entries: ConsoleEntry[]; next: number } };
	/**
	 * Reads the meters on channels 1 and 2 of the audio driver's output and
	 * starts the next reading. The bridge cannot answer later, so a measurement
	 * is two calls `seconds` apart: the first starts it, the second reads it.
	 * `peak` is the largest sample since the previous call; `rms` covers the
	 * last `seconds` of the result: the time the previous call asked for (the
	 * bridge keeps it within 0.2–5 s and within the 480000 samples the meter
	 * holds). `seconds` is 0, and the levels too, when there is no such reading:
	 * no previous call, one less than that time ago, or audio was switched in
	 * between. `dsp` false: audio is off, nothing is read or started. Refused when
	 * no meters feed the [v8] (used without the abstraction). Never turns audio on.
	 */
	measure_audio: {
		params: { seconds: number };
		result: { dsp: boolean; seconds: number; channels: [AudioLevel, AudioLevel] };
	};
	/** Is Max's audio on, as [dspstate~] last reported it. Refused as measure_audio is. */
	get_audio: { params: Empty; result: { dsp: boolean } };
	/** Asks Max to turn audio on or off. Max does it about 0.1 s later: get_audio then shows the state reached. */
	set_audio: { params: { on: boolean }; result: Nothing };
	/** With Max in front, every patch window. In the background, those known from before that are still open, the one the bridge opened, and all behind any of these or behind the bridge's own window. */
	list_patches: { params: Empty; result: { patches: OpenPatch[] } };
	/** Lock edits to one open patch, at its top level: the one of the file `path`, or with `path` null the one titled `title`. Both `null`: go back to following the focused window. */
	select_patch: { params: { title: string | null; path: string | null }; result: { patches: OpenPatch[] } };
	/**
	 * The files of the whole target patch, whatever level the location is at:
	 * the patcher files loaded inside it, each once, and the script boxes. A
	 * file loaded several times is listed with the scripts of one instance.
	 */
	get_files: {
		params: Empty;
		result: {
			patch: PatchIdentity & { unsaved: boolean };
			patchers: PatcherFile[];
			scripts: ScriptBox[];
		};
	};
	/**
	 * Asks Max to open a patcher file, and locks edits to it: until its window
	 * shows up in list_patches, commands on the target are refused. `asked` is
	 * false when Max was asked before and has not shown the window yet: asked
	 * again, it would open a second copy.
	 */
	open_patch: { params: { path: string }; result: { asked: boolean } };
	/**
	 * Asks Max to write the target patch to its file. Refused for a patch that was never saved.
	 * `asked` is false when it has no unsaved edits: the file, perhaps changed on disk, is left alone, and the caller has no write to wait for.
	 */
	save_patch: { params: Empty; result: { patch: SavedPatch; asked: boolean } };
	/**
	 * Asks Max to close the target patch, to open it again from its file:
	 * refused when that would lose something (edits not saved in the patch or in
	 * a file inside it, a patch without a file) or close the bridge. Once it has
	 * closed, list_patches no longer has it. It stays the target: commands on it
	 * are refused until it is open again or another patch is chosen.
	 */
	close_patch: { params: Empty; result: { patch: SavedPatch } };
	/** The node.script boxes of these scripts in the target patch, at any depth and in every instance: how many, and how many have a running process. */
	get_script_state: { params: { scripts: ScriptRef[] }; result: { boxes: number; running: number } };
	/** Tells the boxes get_script_state counts to stop or start their process, whatever `running` says. It does so a moment later: get_script_state then shows it. */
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
export type BridgeEdit = "create_objects" | "connect_objects" | "disconnect_objects" | "delete_object";

/** The command did not run (or was refused); nothing else is sent. */
export interface BridgeFailure {
	ok: false;
	error: string;
}

export type BridgeReply<K extends BridgeCommand> = ({ ok: true } & BridgeCommands[K]["result"]) | BridgeFailure;
