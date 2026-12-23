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

/** A patch that was chosen; `p` is `null` while it is not open. */
export interface Chosen extends PatchIdentity {
	p: Patcher | null;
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

/** The patch in the text of an error. */
export function label({ title, path }: PatchIdentity): string {
	return `"${title}" (${path ?? "never saved"})`;
}

/** Whether the patch is still there. Asking a closed one prints 14 lines of errors in the Max console, each time: ask once, then forget it. */
export function isOpen(p: Patcher): boolean {
	return typeof p.filepath === "string";
}

/** Whether the open patch is the chosen one, also when that was closed and opened again in between: then its file says so. */
export function isSame(chosen: Chosen, open: Patch): boolean {
	return chosen.p === open.p || (chosen.path !== null && chosen.path === open.path);
}
