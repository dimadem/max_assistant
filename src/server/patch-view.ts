/**
 * The patch as the model sees it: a snapshot trimmed for the answer, and
 * warnings from static checks on it, so the agent learns about problems Max
 * only reports in its console.
 */

import { type Box, className, type PatchContext } from "../shared/patch.ts";

const isSignal = (b: Box) => className(b).endsWith("~");
// Feedback through a delay line is legitimate (tapin~ → tapout~ → … → tapin~).
const BREAKS_LOOP = new Set(["tapin~", "tapout~", "delwrite~", "delread~"]);
const loopCarrier = (b: Box | null): b is Box => b !== null && isSignal(b) && !BREAKS_LOOP.has(className(b));

function signalCycles(ctx: PatchContext): string[][] {
	const byId = new Map(ctx.boxes.map((b) => [b.id, b]));
	const adj = new Map<string, string[]>();
	for (const c of ctx.connections) {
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

export function checkPatch(ctx: PatchContext): string[] {
	const byId = new Map(ctx.boxes.map((b) => [b.id, b]));
	const label = (id: string) => {
		const b = byId.get(id);
		return b ? `${b.id} [${b.text || b.maxclass}]` : id;
	};
	const loops = signalCycles(ctx).map(
		(cycle) =>
			`Signal feedback loop without a delay: ${[...cycle, cycle[0] ?? ""].map(label).join(" → ")}. Max will refuse to run it ("infinite recursion"). Remove a patchcord or put tapin~/tapout~ in the loop.`,
	);
	const bogus = ctx.boxes
		.filter((b) => b.maxclass === "jbogus")
		.map(
			(b) =>
				`${label(b.id)} is not a valid Max object (shown with a dashed border). Find the right name with search_objects.`,
		);
	return [...loops, ...bogus];
}

export function warningsOf(ctx: PatchContext): { warnings: string[] } | null {
	const warnings = checkPatch(ctx);
	return warnings.length ? { warnings } : null;
}

// Fields that carry nothing (null port counts, unselected, not a subpatcher,
// no warnings) are left out to keep the answer short.
export function describePatch(ctx: PatchContext, show: { path: boolean; rect: boolean; warnings: boolean }) {
	const selection = ctx.boxes.filter((b) => b.selected).map((b) => b.id);
	return {
		patch: ctx.patch,
		...(show.path ? { path: ctx.path } : {}),
		objects: ctx.boxes.map((b) => ({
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
		connections: ctx.connections,
		...(show.warnings ? warningsOf(ctx) : null),
	};
}

export const FULL = { path: true, rect: true, warnings: true } as const;
