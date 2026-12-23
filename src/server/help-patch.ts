/**
 * What a help patch (.maxhelp) shows: the examples are in its tabs, and the
 * top level is little more than the header.
 */

import type { PatchContent } from "../shared/patch.ts";
import { convertMaxpat, type RawMaxpat } from "./maxpat.ts";

interface HelpTab {
	name: string;
	patch: PatchContent;
}

/** The tabs that have something in them, in the order of Max: that of their boxes, left to right, then down. */
export function helpTabs(raw: RawMaxpat): HelpTab[] {
	return raw.patcher.boxes
		.flatMap(({ box: { patcher, patching_rect, text = "" } }) => {
			const [x, y] = patching_rect;
			return patcher?.showontab && patcher.boxes.length > 0 ? [{ patcher, x, y, text }] : [];
		})
		.sort((a, b) => a.x - b.x || a.y - b.y)
		.map(({ patcher, text }) => ({
			// p basic, p "list input"
			name: text.replace(/^p(atcher)? /, "").replaceAll('"', ""),
			patch: convertMaxpat({ patcher }),
		}));
}

/** The tab to show when none is asked for: the first with a patchcord, as the others only explain. */
export const exampleTab = (tabs: HelpTab[]): HelpTab | null =>
	tabs.find(({ patch }) => patch.connections.length > 0) ?? tabs[0] ?? null;
