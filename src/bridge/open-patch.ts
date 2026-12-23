/**
 * Reading a patch, and telling patches and boxes apart: with ===.
 *
 * In one [v8] Max gives the same Maxobj for a box and the same Patcher for a
 * patcher every time, however it is reached (Max 9.2.2). Two things end that:
 *  - Max reads the file of an open patch again, as it does by itself when the
 *    file changes on disk: the Patcher stays, all its boxes are others. Of an
 *    abstraction inside a patch the Patcher is another one, too.
 *  - The object is put into a Global: from then on it is not === itself in the
 *    script that did it (shared.ts holds none). Between two [v8]s it never is.
 */

import type { PatchIdentity } from "../shared/patch.ts";

/** An open patch, as it was when it was read. */
export interface Patch extends PatchIdentity {
	p: Patcher;
}

function cleanTitle(title: string): string {
	return title.replace(/\s*\((unlocked|presentation|locked)\)\s*$/i, "");
}

export function read(p: Patcher): Patch {
	return { p, title: cleanTitle(p.wind.title || p.name), path: p.filepath || null };
}

/** The patch as the contract names it: without its Patcher. */
export function identityOf({ title, path }: PatchIdentity): PatchIdentity {
	return { title, path };
}

/** Whether the patch is still there. Asking a closed one prints 14 lines of errors in the Max console, each time: ask once, then forget it. */
export function isOpen(p: Patcher): boolean {
	return typeof p.filepath === "string";
}

/** The same patch, also when it was closed and opened again in between: then its file says so. */
export function isSame(a: Patch, b: Patch): boolean {
	return a.p === b.p || (a.path !== null && a.path === b.path);
}
