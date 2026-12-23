/**
 * Telling one open patch from another by what the bridge remembers of it, and
 * keeping the list of open patches when only a part of the windows can be
 * read. No Max API here.
 */

export interface PatchIdentity {
	/** Window title without its "(unlocked)"… suffix */
	title: string;
	/** Its file, as Patcher.filepath: "" when it was never saved */
	path: string;
}

/** The file says which patch it is: two can have the same title, and a title can change. Only a patch without a file goes by its title. */
export function samePatch(a: PatchIdentity, b: PatchIdentity): boolean {
	return a.path === b.path && (a.path !== "" || a.title === b.title);
}

/**
 * `known`, all of them open, brought up to date with `seen`: windows read just
 * now, but not all there are. Each window seen replaces one known patch, so
 * two unsaved patches of the same title stay two.
 */
export function withSeen<Patch extends PatchIdentity>(known: Patch[], seen: Patch[]): Patch[] {
	const unseen = [...known];
	for (const patch of seen) {
		const at = unseen.findIndex((other) => samePatch(other, patch));
		if (at >= 0) unseen.splice(at, 1);
	}
	return [...unseen, ...seen];
}
