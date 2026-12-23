/**
 * Max's JavaScript API for [v8], Max 9.2 — only what the bridge uses.
 *
 * Declared from Cycling '74's JS API reference for Max 9
 * (https://docs.cycling74.com) and corrected by what Max 9.2.1 returns (read in
 * a live patch): where the reference says `undefined`, or names no absent value
 * at all, Max returns `null`; its booleans are 0 or 1; message arguments (`any`
 * in the reference) are Max atoms. `require`, the "http" module and the
 * properties of a Global are not in the reference: they are declared as the
 * bridge relies on them.
 */

// --- jsthis: the [v8] object. In global code it is `this` and `globalThis`
// (the same object), so its properties are the script's global variables.

/** 1: reload the script when its file changes. Max keeps watching once it was set, also when a later version of the script fails or does not set it. */
declare var autowatch: number;
/** Counted when the global code has run. */
declare var inlets: number;
declare var outlets: number;
/** The [v8] box */
declare var box: Maxobj;
/** The patcher the [v8] box is in */
declare var patcher: Patcher;
/** The file name, then the arguments typed into the box */
declare var jsarguments: readonly string[];
declare var max: Max;

/** Prints to the Max console (no line break of its own). */
declare function post(...args: (string | number)[]): void;
/** Sends `selector` and its arguments to the receivers named `objectName`. */
declare function messnamed(objectName: string, selector: string, ...args: (string | number)[]): void;

interface Max {
	/** `null` while no patcher window of Max is in front */
	readonly frontpatcher: Patcher | null;
}

interface MaxobjConnection {
	readonly srcobject: Maxobj;
	readonly srcoutlet: number;
	readonly dstobject: Maxobj;
	readonly dstinlet: number;
}

interface Maxobj {
	readonly maxclass: string;
	/** "" when the box has no name */
	varname: string;
	/** [left, top, right, bottom] */
	readonly rect: [number, number, number, number];
	readonly selected: 0 | 1;
	readonly boxtext: string;
	/** The patcher the box is in */
	readonly patcher: Patcher;
	readonly patchcords: { readonly inputs: MaxobjConnection[]; readonly outputs: MaxobjConnection[] };
	message(message: string, ...args: (string | number)[]): void;
	/** A number, a string, a list of them, or `null` when the attribute has no value. */
	getattr(name: string): unknown;
	setattr(name: string, value: string): void;
	/** `null` for a box that holds no patcher. Of a poly~, the reference has an instance number as argument: without it, one instance. */
	subpatcher(): Patcher | null;
}

interface Wind {
	title: string;
	readonly visible: 0 | 1;
	/** Whether the patcher has changes that are not in its file; right also for one that has no window open */
	readonly dirty: 0 | 1;
	/** [left, top, right, bottom], screen coordinates */
	location: [number, number, number, number];
	readonly assoc: Patcher;
	/** The next visible patcher window towards the back; `null` after the last */
	readonly next: Wind | null;
}

declare class Patcher {
	/** A new patcher, not on screen yet. */
	constructor();
	readonly name: string;
	/** "" for a patcher that is not a file. Of a closed patcher: `undefined`, and 14 lines of "bad object" errors in the Max console for each reading. */
	readonly filepath: string | undefined;
	readonly wind: Wind;
	/** The box that holds this patcher; `null` for a top-level one */
	readonly box: Maxobj | null;
	readonly parentpatcher: Patcher | null;
	/** `null` in an empty patcher */
	readonly firstobject: Maxobj | null;
	/** Calls `fn` with every box of this patcher. The bridge returns true from it; the reference does not say what the value does. */
	apply(fn: (obj: Maxobj) => boolean): void;
	/** `null` when no box has this name */
	getnamed(name: string): Maxobj | null;
	/**
	 * The reference has `classname: string, ...args: any[]`. The bridge passes
	 * the atoms of a box as the user wrote them, and the first can be a number.
	 * An unknown class gives a box of maxclass "jbogus".
	 */
	newdefault(left: number, top: number, ...classnameAndArgs: (string | number)[]): Maxobj;
	remove(object: Maxobj): void;
	connect(fromObj: Maxobj, outlet: number, toObj: Maxobj, inlet: number): void;
	disconnect(fromObj: Maxobj, outlet: number, toObj: Maxobj, inlet: number): void;
	/** Any message [thispatcher] takes. */
	message(name: string): void;
}

declare class Task {
	constructor(fn: () => void);
	/** Milliseconds between repeats */
	interval: number;
	/** Without `n`: until cancelled. */
	repeat(n?: number): void;
	cancel(): void;
}

declare class File {
	/** Opens the file: an absolute path, or a name on Max's search path. */
	constructor(filename: string, access: "read" | "write");
	readonly isopen: 0 | 1;
	/** Absolute path of the folder the file is in */
	readonly foldername: string;
	/** The end of the file, in bytes */
	eof: number;
	/** At most `count` characters from the current position. The reference has no `null`; an empty file was not tried. */
	readstring(count: number): string | null;
	writestring(text: string): void;
	close(): void;
}

/**
 * Storage shared by every script that names the same namespace. `Stored`
 * types its properties, which the reference leaves open; one that was never
 * set reads `undefined`.
 */
declare const Global: new <Stored>(namespace: string) => { [Property in keyof Stored]: Stored[Property] | undefined };

// --- "http", Max 9.2's built-in module (the subset of Node's the bridge serves with)

interface MaxHttpRequest {
	readonly method: string;
	readonly url: string;
	readonly headers: { readonly [name: string]: unknown };
	/** The whole body */
	text(): Promise<string>;
}

interface MaxHttpResponse {
	writeHead(status: number, headers: { [name: string]: string }): void;
	end(body: string): void;
}

interface MaxHttpServer {
	readonly listening: boolean;
	on(event: "error", listener: (error: unknown) => void): void;
	listen(port: number, host: string, onListening: () => void): void;
	close(): void;
}

interface MaxHttp {
	/** The bridge returns the promise of an answer that is still to come, or nothing; what Max does with it is not documented. */
	createServer(onRequest: (req: MaxHttpRequest, res: MaxHttpResponse) => Promise<void> | undefined): MaxHttpServer;
}

declare function require(id: "http"): MaxHttp;
