/**
 * Reading a patch, and telling patches apart.
 *
 * Max reads a patch again by itself when its file changes on disk. The Patcher
 * stays and goes on answering; its boxes are others. Max gives the same Maxobj
 * for the same box every time (===), so a Maxobj kept from before that belongs
 * to no box any more (Max 9.2.2).
 */

export interface PatchIdentity {
	/** Window title without its "(unlocked)"… suffix */
	title: string;
	/** Its file, as Patcher.filepath: "" when it was never saved */
	path: string;
	/** Its first box, `null` in an empty patch */
	first: Maxobj | null;
}

/** An open patch, as it was when it was read. */
export interface Patch extends PatchIdentity {
	p: Patcher;
}

function cleanTitle(title: string): string {
	return title.replace(/\s*\((unlocked|presentation|locked)\)\s*$/i, "");
}

export function read(p: Patcher): Patch {
	return { p, title: cleanTitle(p.wind.title || p.name), path: p.filepath ?? "", first: p.firstobject };
}

/** Whether the patch is still there. Asking a closed one prints 14 lines of errors in the Max console, each time: ask once, then forget it. */
export function isOpen(p: Patcher): boolean {
	return typeof p.filepath === "string";
}

/** The same box or the same file: the same patch. Two unsaved patches can have the same title; only while both are empty do they pass for one. */
export function isSame(a: PatchIdentity, b: PatchIdentity): boolean {
	if (a.first === b.first) return a.first !== null || (a.path === b.path && a.title === b.title);
	return a.path !== "" && a.path === b.path;
}

export function samePatcher(a: Patcher, b: Patcher): boolean {
	return a === b || (a.wind.title === b.wind.title && a.filepath === b.filepath);
}
