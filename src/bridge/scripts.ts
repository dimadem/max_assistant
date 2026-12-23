/**
 * Restarting the scripts of the target patch. From the documentation only, not
 * tried in a live Max: node.script's `script stop` / `script start` and its
 * `running` and `args` attributes; `compile`, with which js, v8, jsui and v8ui
 * read their file again.
 */

import type { ScriptRef } from "../shared/bridge-contract.ts";
import { atomsOf, contentsOf, NODE } from "./contents.ts";
import { NO_TARGET } from "./files.ts";
import type { Handlers } from "./handler.ts";
import { listObjects } from "./location.ts";
import { pickTarget } from "./target.ts";

// The boxes of these scripts, in every instance of the files they are in.
function boxesOf(target: Patcher, wanted: ScriptRef[]): { node: Maxobj[]; compiled: Maxobj[] } {
	const boxes = contentsOf(target, listObjects)
		.scripts.filter(({ file, patcher }) => wanted.some((ref) => ref.file === file && ref.patcher === patcher))
		.map(({ box }) => box);
	return {
		node: boxes.filter((box) => box.maxclass === NODE),
		compiled: boxes.filter((box) => box.maxclass !== NODE),
	};
}

export const scriptCommands: Handlers<"get_running" | "control_script"> = {
	get_running(cmd) {
		const target = pickTarget();
		if (!target) return { ok: false, error: NO_TARGET };
		const { node } = boxesOf(target, cmd.scripts);
		return { ok: true, boxes: node.length, running: node.filter((box) => box.getattr("running") === 1).length };
	},

	control_script(cmd) {
		const target = pickTarget();
		if (!target) return { ok: false, error: NO_TARGET };
		const { node, compiled } = boxesOf(target, cmd.scripts);
		if (cmd.action === "compile") {
			for (const box of compiled) box.message("compile");
			return { ok: true, boxes: compiled.length };
		}
		// `start` takes the arguments along: node.script uses `args` by itself only when it starts with the patch.
		for (const box of node)
			box.message("script", cmd.action, ...(cmd.action === "start" ? atomsOf(box.getattr("args")) : []));
		return { ok: true, boxes: node.length };
	},
};
