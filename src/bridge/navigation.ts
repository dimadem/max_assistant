/**
 * Reading the patch and choosing where edits go — the patch, and the level
 * inside it. None of these opens a patch.
 */

import type { PatchContext } from "../shared/patch.ts";
import type { Handlers, Outcome } from "./handler.ts";
import { isStandalone } from "./host.ts";
import { currentLevel, enter, goAlong, isSubpatcher, leave, startAt } from "./location.ts";
import type { Patch } from "./open-patch.ts";
import { notFound, objectsById, snapshot } from "./snapshot.ts";
import { findTarget, listPatches, lock, needTarget, openPatches } from "./target.ts";

const NO_PATCH: PatchContext = { patch: null, level: [], boxes: [], connections: [] };
const NO_PATCH_NOTE = "No patch window found besides the assistant. A new one will be opened on the first edit.";

export const navigationCommands: Handlers<
	"get_context" | "list_patches" | "select_patch" | "open_subpatcher" | "close_subpatcher"
> = {
	get_context() {
		const found = findTarget();
		if (!found.ok) return found;
		if (!found.target) return { ok: true, context: NO_PATCH, note: NO_PATCH_NOTE };
		goAlong(found.target);
		const shown = show(found.target);
		return shown.ok ? { ...shown, note: null } : shown;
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
			const [chosen, ...others] = openPatches().filter((patch) =>
				path === null ? patch.title === title : patch.path === path,
			);
			if (!chosen || others.length) {
				const titles = listPatches().map((p) => `"${p.title}"`);
				return {
					ok: false,
					error: `${chosen ? "More than one" : "No"} open patch is ${path === null ? `titled "${title}"` : `the file "${path}"`}. Open patches: ${titles.join(", ") || "none"}`,
				};
			}
			lock(chosen);
		}
		const found = findTarget();
		startAt(found.ok ? found.target : null);
		return { ok: true, patches: listPatches() };
	},

	open_subpatcher(cmd) {
		const found = needTarget();
		if (!found.ok) return found;
		const at = currentLevel(found.target);
		if (!at.ok) return at;
		const box = objectsById(at.patcher).get(cmd.id);
		if (!box) return { ok: false, error: notFound(cmd.id) };
		if (!isSubpatcher(box)) {
			return {
				ok: false,
				error: `${cmd.id} is not a subpatcher: only [p name] boxes can be opened, not abstractions or bpatchers that load a file`,
			};
		}
		enter(box, at);
		return show(found.target);
	},

	close_subpatcher() {
		const found = needTarget();
		if (!found.ok) return found;
		const at = currentLevel(found.target);
		if (!at.ok) return at;
		if (!leave()) return { ok: false, error: "already at the top level" };
		return show(found.target);
	},
};

function show(target: Patch): Outcome<{ context: PatchContext }> {
	const at = currentLevel(target);
	return at.ok ? { ok: true, context: snapshot(at) } : at;
}
