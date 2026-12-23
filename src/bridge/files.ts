/**
 * The files of the target patch, and Max's own part in working on them:
 * opening, saving and closing a patch. Max does these after the command is
 * answered, so the caller looks for the result: a window in list_patches, a
 * file that changed.
 *
 * Seen in Max 9.2.2: `; max openfile`, which opens a second copy of a patch
 * that is open already, and with the screen locked shows the window only when
 * the next one opens; [thispatcher]'s `write`, which saves a patch that has a
 * file without asking and clears Wind.dirty, that of its [p name] levels too;
 * `wclose`, after which the window is out of the list in the same turn. Max
 * marks a patcher as modified also when the script of a node.script, or of a v8
 * with autowatch, in it changed on disk.
 */

import type { ScriptBox } from "../shared/bridge-contract.ts";
import { contentsOf, NODE } from "./contents.ts";
import type { Handlers } from "./handler.ts";
import { isStandalone } from "./host.ts";
import { listObjects, startAt } from "./location.ts";
import { identityOf } from "./open-patch.ts";
import { closeTarget, lockTo, needTarget } from "./target.ts";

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
		const found = needTarget();
		if (!found.ok) return found;
		const { target } = found;
		const { unsaved, patchers, scripts } = contentsOf(target.p, listObjects);
		return {
			ok: true,
			patch: { ...identityOf(target), unsaved },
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
		const file = { p: null, title: nameOf(cmd.path).replace(/\.maxpat$/, ""), path: cmd.path };
		const asked = lockTo(file);
		startAt(file);
		// Max files the patch under this name (for `closefile`, not used here): a new one each time.
		if (asked) messnamed("max", "openfile", `max_assistant_${Date.now()}`, cmd.path);
		return { ok: true, asked };
	},

	save_patch() {
		const found = needTarget();
		if (!found.ok) return found;
		const { title, path, p } = found.target;
		if (!path)
			return {
				ok: false,
				error: "This patch was never saved: Max would ask where to put it. Ask the user to save it once (File > Save).",
			};
		// Of the patch itself: `write` does not save the files inside it.
		const { unsaved } = contentsOf(p, listObjects);
		if (unsaved) p.message("write");
		return { ok: true, patch: { title, path }, asked: unsaved };
	},

	close_patch() {
		const found = needTarget();
		if (!found.ok) return found;
		if (!isStandalone())
			return {
				ok: false,
				error:
					"The bridge lives in this patch and would close with it. Ask the user to close and open the patch by hand.",
			};
		const { title, path, p } = found.target;
		if (!path) return { ok: false, error: "This patch was never saved: there is no file to open it from again." };
		// Looked up in the turn that closes: the user may have edited since any earlier look.
		const { unsaved, patchers } = contentsOf(p, listObjects);
		const modified = [{ path, unsaved }, ...patchers].filter((file) => file.unsaved).map((file) => nameOf(file.path));
		if (modified.length)
			return {
				ok: false,
				error: `Max has unsaved changes that closing would lose: ${modified.join(", ")} (paths: get_project_files, \`unsaved: true\`). They may be edits, or only Max's mark on a patcher whose node.script or v8 file changed on disk: Max does not tell which. Ask the user. save_patch saves the patch itself; a file inside it the user saves in Max.`,
			};
		startAt(found.target);
		closeTarget(found.target); // nothing may read the patch after this
		return { ok: true, patch: { title, path } };
	},
};
