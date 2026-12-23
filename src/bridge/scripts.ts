/**
 * Restarting the scripts of the target patch, as Max 9.2.2 does it.
 *
 * node.script: `script stop` and `script start` show in `running` some
 * milliseconds later. A box that started two processes (autostart both in its
 * text and saved with the patch) can read `running` 0 while one is alive: only
 * `stop` ends that one, so it is always sent.
 *
 * js, v8, jsui, v8ui: `compile` alone is not enough — v8 and v8ui compile the
 * old text again, js and jsui look for the file by its name and may not find
 * it. With the full path all four read the file.
 */

import type { ScriptRef } from "../shared/bridge-contract.ts";
import { atomsOf, contentsOf, NODE, scriptFile } from "./contents.ts";
import type { Handlers } from "./handler.ts";
import { listObjects } from "./location.ts";
import { needTarget } from "./target.ts";

// The boxes of these scripts, in every instance of the files they are in, and the file as each names it.
function boxesOf(target: Patcher, wanted: ScriptRef[]): { node: Maxobj[]; compiled: { box: Maxobj; file: string }[] } {
	const { scripts } = contentsOf(target, listObjects);
	const found = scripts.filter(({ file, patcher }) =>
		wanted.some((ref) => ref.file === file && ref.patcher === patcher),
	);
	return {
		node: found.filter(({ box }) => box.maxclass === NODE).map(({ box }) => box),
		compiled: found.filter(({ box }) => box.maxclass !== NODE),
	};
}

export const scriptCommands: Handlers<"get_script_state" | "control_script" | "compile_script"> = {
	get_script_state(cmd) {
		const found = needTarget();
		if (!found.ok) return found;
		const { node } = boxesOf(found.target.p, cmd.scripts);
		return { ok: true, boxes: node.length, running: node.filter((box) => box.getattr("running") === 1).length };
	},

	control_script(cmd) {
		const found = needTarget();
		if (!found.ok) return found;
		const { node } = boxesOf(found.target.p, cmd.scripts);
		// `start` takes the arguments along: node.script uses `args` by itself only when it starts with the patch.
		for (const box of node)
			box.message("script", cmd.action, ...(cmd.action === "start" ? atomsOf(box.getattr("args")) : []));
		return { ok: true, boxes: node.length };
	},

	compile_script(cmd) {
		const found = needTarget();
		if (!found.ok) return found;
		const { compiled } = boxesOf(found.target.p, cmd.scripts);
		for (const { box, file } of compiled) {
			box.message("compile", cmd.path);
			// A jsui takes the path for its `filename`, which is saved with the patch. Max may print "can't find file" here; the new code stays.
			if (scriptFile(box) !== file) box.setattr("filename", file);
		}
		return { ok: true, boxes: compiled.length };
	},
};
