/**
 * The files of the target patch, and Max's own part in working on them:
 * opening, saving and closing a patch. Max does these after the command is
 * answered, so the caller looks for the result: a window in list_patches, a
 * file that changed.
 *
 * Seen in Max 9.2: Patcher.filepath, `; max openfile`, and [thispatcher]'s
 * `write`, which saves a patch that has a file without asking. From the
 * documentation only: Wind.dirty and `wclose`.
 */

import type { ScriptBox } from "../shared/bridge-contract.ts";
import { contentsOf, NODE } from "./contents.ts";
import { remember } from "./entry.ts";
import type { Handlers } from "./handler.ts";
import { isStandalone } from "./host.ts";
import { leaveTo, listObjects } from "./location.ts";
import { forgetTexts } from "./snapshot.ts";
import { closeTarget, pickTarget } from "./target.ts";

export const NO_TARGET =
	"No patch is chosen: click its window in Max, choose an open one with select_patch, or open a file with open_patch.";

const nameOf = (path: string) => path.split("/").pop() ?? path;

// Max's own search, from the bridge's patcher: a full path, or a name on the search path.
function findFile(name: string): string | null {
	const f = new File(name, "read");
	if (!f.isopen) return null;
	const folder = f.foldername;
	f.close();
	return `${folder.replace(/\/+$/, "")}/${nameOf(name)}`;
}

export const fileCommands: Handlers<"get_files" | "open_patch" | "save_patch" | "close_patch"> = {
	get_files() {
		const target = pickTarget();
		if (!target) return { ok: false, error: NO_TARGET };
		const { title, path } = remember(target);
		const { unsaved, patchers, scripts } = contentsOf(target, listObjects);
		return {
			ok: true,
			patch: { title, path: path || null, unsaved },
			patchers,
			scripts: scripts
				.filter((script) => !script.repeated)
				.map(
					({ box, file, patcher }): ScriptBox => ({
						object: box.maxclass,
						file,
						patcher,
						found: findFile(file),
						running: box.maxclass === NODE ? box.getattr("running") === 1 : null,
					}),
				),
		};
	},

	open_patch(cmd) {
		if (!isStandalone())
			return {
				ok: false,
				error: "The bridge lives in the patch it edits: it can't work on another one. Open it in Max by hand.",
			};
		// Max files the patch under this name (for `closefile`, not used here): a new one each time.
		messnamed("max", "openfile", `max_assistant_${Date.now()}`, cmd.path);
		return { ok: true };
	},

	save_patch() {
		const target = pickTarget();
		if (!target) return { ok: false, error: NO_TARGET };
		const path = target.filepath;
		if (!path)
			return {
				ok: false,
				error: "This patch was never saved: Max would ask where to put it. Ask the user to save it once (File > Save).",
			};
		// Of the patch itself: `write` does not save the files inside it.
		const { unsaved } = contentsOf(target, listObjects);
		if (unsaved) target.message("write");
		return { ok: true, path, asked: unsaved };
	},

	close_patch() {
		const target = pickTarget();
		if (!target) return { ok: false, error: NO_TARGET };
		if (!isStandalone())
			return {
				ok: false,
				error:
					"The bridge lives in this patch and would close with it. Ask the user to close and open the patch by hand.",
			};
		const path = target.filepath;
		if (!path) return { ok: false, error: "This patch was never saved: there is no file to open it from again." };
		// Looked up in the turn that closes: the user may have edited since any earlier look.
		const { unsaved, patchers } = contentsOf(target, listObjects);
		const modified = [{ path, unsaved }, ...patchers].filter((file) => file.unsaved).map((file) => nameOf(file.path));
		if (modified.length)
			return {
				ok: false,
				error: `Edits in Max that are not saved would be lost: ${modified.join(", ")} (paths: get_project_files, \`unsaved: true\`). save_patch saves the patch itself, overwriting its file; a file inside it the user saves or closes in Max. Ask the user which version to keep.`,
			};
		leaveTo(null);
		forgetTexts();
		closeTarget(target); // nothing may read the patch after this
		return { ok: true, path };
	},
};
