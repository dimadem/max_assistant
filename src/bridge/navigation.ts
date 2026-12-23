/**
 * Reading the patch and choosing where mutations go — the patch, and the level
 * inside it. None of these opens a patch.
 */

import { EMPTY_PATCH, type PatchContext } from "../shared/patch.ts";
import type { Handlers, Outcome } from "./handler.ts";
import { isStandalone } from "./host.ts";
import { currentLevel, enter, isSubpatcher, leave, leaveTo, sameLevel } from "./location.ts";
import { resolveById, snapshot } from "./snapshot.ts";
import { knownPatches, listPatches, lock, pickTarget } from "./target.ts";

const NO_PATCH = "No patch window found besides the assistant. A new one will be opened on the first edit.";

export const navigation: Handlers<
	"get_context" | "list_patches" | "select_patch" | "open_subpatcher" | "close_subpatcher"
> = {
	get_context() {
		const target = pickTarget();
		if (target) return { ok: true, context: snapshot(currentLevel(target) || target), note: null };
		return { ok: true, context: EMPTY_PATCH, note: NO_PATCH };
	},

	list_patches() {
		return { ok: true, patches: listPatches() };
	},

	select_patch(cmd) {
		if (!isStandalone())
			return { ok: false, error: "The bridge lives in the patch it edits: there is no other patch to select." };
		const { title, path } = cmd;
		if (title === null && path === null) lock(null);
		else {
			const [chosen, ...others] = knownPatches().filter((e) => (path === null ? e.title === title : e.path === path));
			if (!chosen || others.length) {
				const titles = listPatches().map((p) => `"${p.title}"`);
				return {
					ok: false,
					error: `${chosen ? "More than one" : "No"} open patch is ${path === null ? `titled "${title}"` : `the file "${path}"`}. Open patches: ${titles.join(", ") || "none"}`,
				};
			}
			lock(chosen);
		}
		leaveTo(null); // a chosen patch starts at its top level
		return { ok: true, patches: listPatches() };
	},

	open_subpatcher(cmd) {
		const target = pickTarget();
		if (!target) return { ok: false, error: NO_PATCH };
		const at = sameLevel(target);
		if (!at.ok) return at;
		const box = resolveById(at.level, cmd.id);
		if (!box) return { ok: false, error: `object not found: ${cmd.id}` };
		if (!isSubpatcher(box)) {
			return {
				ok: false,
				error: `${cmd.id} is not a subpatcher: only [p name] boxes can be opened, not abstractions or bpatchers that load a file`,
			};
		}
		enter(box);
		return arrive(target);
	},

	close_subpatcher() {
		const target = pickTarget();
		if (!target) return { ok: false, error: NO_PATCH };
		const at = sameLevel(target);
		if (!at.ok) return at;
		if (!leave()) return { ok: false, error: "already at the top level" };
		return arrive(target);
	},
};

// The level the location leads to after a step in or out.
function arrive(target: Patcher): Outcome<{ context: PatchContext }> {
	const at = sameLevel(target);
	return at.ok ? { ok: true, context: snapshot(at.level) } : at;
}
