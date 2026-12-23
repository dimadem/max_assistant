/**
 * What a patch is made of on disk: the patcher files loaded inside it, and the
 * boxes that run a script file. No Max API here: a patcher and a box are
 * described as far as they are read.
 */

import type { ScriptRef } from "../shared/bridge-contract.ts";

interface PatcherLike {
	/** "" for a patcher that is not a file: an unsaved patch, or a [p name], which belongs to the file around it */
	readonly filepath: string | undefined;
	readonly wind: { readonly dirty: 0 | 1 };
}

interface BoxLike<P> {
	readonly maxclass: string;
	readonly boxtext: string;
	getattr(name: string): unknown;
	subpatcher(): P | null;
}

interface Script<B> extends ScriptRef {
	box: B;
	/** The box is in another instance of a file that was gone through already */
	repeated: boolean;
}

interface Contents<B> {
	/** Of the patch itself, its [p name] levels included */
	unsaved: boolean;
	/** The files loaded inside it, each once; `unsaved` when any of its instances is */
	patchers: { path: string; unsaved: boolean }[];
	scripts: Script<B>[];
}

/** The object that runs its script in a process of its own */
export const NODE = "node.script";
// Where a box names its file. Not here: v8.codebox, jstrigger and node.codebox, which have no file.
const FILE_IN_TEXT = ["js", "v8", NODE];
const FILE_IN_ATTRIBUTE = ["jsui", "v8ui"];

/** The first argument in the text of a box, `null` when it has none before its attributes: `js "my script.js" 1 @autowatch 1` → `my script.js`. */
export function firstArgument(boxtext: string): string | null {
	const [, quoted, plain] = /^\s*\S+\s+(?:"((?:\\.|[^"\\])*)"|((?:\\.|[^\s\\])+))/.exec(boxtext) ?? [];
	if (plain?.startsWith("@")) return null;
	return (quoted ?? plain ?? "").replace(/\\(.)/g, "$1") || null;
}

/** The file a box runs, as the box names it; `null` for a box that runs none. */
export function scriptFile(box: BoxLike<unknown>): string | null {
	if (FILE_IN_TEXT.includes(box.maxclass)) return firstArgument(box.boxtext);
	if (!FILE_IN_ATTRIBUTE.includes(box.maxclass)) return null;
	const file = box.getattr("filename");
	return typeof file === "string" && file ? file : null;
}

/** The value of an attribute as message arguments: none when it has no value. */
export function atomsOf(value: unknown): (string | number)[] {
	const values: unknown[] = Array.isArray(value) ? value : [value];
	return values.filter((v): v is string | number => typeof v === "number" || (typeof v === "string" && v !== ""));
}

// Anything but a clear "not modified" counts as unsaved: closing would lose the edits.
function isUnsaved(level: PatcherLike): boolean {
	try {
		return level.wind.dirty !== 0;
	} catch {
		return true;
	}
}

/** Goes through the whole patch `top`; `boxesOf` gives the boxes of one level. Of a poly~ only one instance is seen (Maxobj.subpatcher). */
export function contentsOf<P extends PatcherLike, B extends BoxLike<P>>(
	top: P,
	boxesOf: (level: P) => B[],
): Contents<B> {
	const files = new Map<string, boolean>(); // path → unsaved, in the order they are found
	const scripts: Script<B>[] = [];
	const visit = (level: P, path: string, repeated: boolean) => {
		files.set(path, files.get(path) === true || isUnsaved(level));
		for (const box of boxesOf(level)) {
			const file = scriptFile(box);
			if (file) scripts.push({ box, file, patcher: path || null, repeated });
			const inside = box.subpatcher();
			if (!inside) continue;
			const own = inside.filepath;
			if (own) visit(inside, own, repeated || files.has(own));
			else visit(inside, path, repeated);
		}
	};
	visit(top, top.filepath ?? "", false);
	const [itself, ...patchers] = [...files].map(([path, unsaved]) => ({ path, unsaved }));
	return { unsaved: itself?.unsaved ?? true, patchers, scripts };
}
