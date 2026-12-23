/**
 * The patch as the model sees it: a snapshot trimmed for the answer, and
 * warnings from static checks on it, so the agent learns about problems Max
 * only reports in its console.
 */

import type { Box, PatchContent, PatchContext } from "../shared/patch.ts";
import { patchOnDisk } from "./project-files.ts";

/** The object class of a box: `newobj` (and invalid) boxes carry it as the first word of their text. */
export function className(b: Box): string {
	if (b.maxclass === "newobj" || b.maxclass === "jbogus") {
		return b.text.trim().split(/\s+/)[0] || b.maxclass;
	}
	return b.maxclass;
}

const isSignal = (b: Box) => className(b).endsWith("~");
// Feedback through a delay line is legitimate (tapin~ → tapout~ → … → tapin~).
const BREAKS_LOOP = new Set(["tapin~", "tapout~", "delwrite~", "delread~"]);
const loopCarrier = (b: Box | null): b is Box => b !== null && isSignal(b) && !BREAKS_LOOP.has(className(b));

function signalCycles({ boxes, connections }: PatchContent): string[][] {
	const byId = new Map(boxes.map((b) => [b.id, b]));
	const adj = new Map<string, string[]>();
	for (const c of connections) {
		if (!loopCarrier(byId.get(c.from) ?? null) || !loopCarrier(byId.get(c.to) ?? null)) continue;
		adj.set(c.from, [...(adj.get(c.from) ?? []), c.to]);
	}
	const cycles: string[][] = [];
	const state = new Map<string, "open" | "done">();
	const stack: string[] = [];
	const visit = (n: string) => {
		state.set(n, "open");
		stack.push(n);
		for (const m of adj.get(n) ?? []) {
			if (state.get(m) === "open") cycles.push(stack.slice(stack.indexOf(m)));
			else if (!state.has(m)) visit(m);
		}
		stack.pop();
		state.set(n, "done");
	};
	for (const n of adj.keys()) if (!state.has(n)) visit(n);
	return cycles;
}

export function checkPatch(content: PatchContent): string[] {
	const byId = new Map(content.boxes.map((b) => [b.id, b]));
	const label = (id: string) => {
		const b = byId.get(id);
		return b ? `${b.id} [${b.text || b.maxclass}]` : id;
	};
	const loops = signalCycles(content).map(
		(cycle) =>
			`Signal feedback loop without a delay: ${[...cycle, cycle[0] ?? ""].map(label).join(" → ")}. Max will refuse to run it ("infinite recursion"). Remove a patchcord or put tapin~/tapout~ in the loop.`,
	);
	const bogus = content.boxes
		.filter((b) => b.maxclass === "jbogus")
		.map(
			(b) =>
				`${label(b.id)} is not a valid Max object (shown with a dashed border). Find the right name with search_objects.`,
		);
	return [...loops, ...bogus];
}

function warningsOf(content: PatchContent): { warnings: string[] } | null {
	const warnings = checkPatch(content);
	return warnings.length ? { warnings } : null;
}

/** What is on a level. Fields that carry nothing (null port counts, unselected, not a subpatcher, no warnings) are left out to keep the answer short. */
export function describeContent(content: PatchContent, show: { rect: boolean }) {
	const selection = content.boxes.filter((b) => b.selected).map((b) => b.id);
	return {
		objects: content.boxes.map((b) => ({
			id: b.id,
			maxclass: b.maxclass,
			text: b.text,
			...(show.rect ? { rect: b.rect } : {}),
			...(b.inlets === null ? {} : { inlets: b.inlets }),
			...(b.outlets === null ? {} : { outlets: b.outlets }),
			...(b.selected ? { selected: true } : {}),
			...(b.subpatcher ? { subpatcher: true } : {}),
		})),
		...(selection.length ? { selection } : {}),
		connections: content.connections,
		...warningsOf(content),
	};
}

/** Which patch, and which level of it. */
export const placeOf = ({ patch, level }: PatchContext) => ({ patch: patch && patchOnDisk(patch), level });

/** A level of the live patch: where it is, and what is there. */
export const describePatch = (context: PatchContext) => ({
	...placeOf(context),
	...describeContent(context, { rect: true }),
});

/** Where an edit went, and what is wrong there now. */
export const describeEdit = (context: PatchContext) => ({ ...placeOf(context), ...warningsOf(context) });
