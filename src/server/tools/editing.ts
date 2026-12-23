/**
 * Tools that edit the patch: create boxes (one, or a fragment of boxes and
 * cords), connect, disconnect, delete. Here what the agent writes becomes a
 * box spec, boxes it may not create are refused, a fragment is laid out, and
 * a refused patchcord is answered with the documented ports of its objects.
 */

import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type {
	Atom,
	BoxKind,
	BoxSpec,
	BridgeCommands,
	BridgeMutation,
	BridgeReply,
	FailedObject,
	FragmentFailures,
} from "../../shared/bridge-contract.ts";
import { type Connection, className, EMPTY_PATCH, type PatchContext } from "../../shared/patch.ts";
import { BRIDGE_INFO, callBridge } from "../bridge-client.ts";
import { reference } from "../max-docs.ts";
import type { Port, RefSummary } from "../object-index.ts";
import { warningsOf } from "../patch-view.ts";
import { VOLUMES } from "../project-files.ts";
import { SCRIPTS_ALLOWED, scriptObject, scriptRefusal } from "../project-scripts.ts";
import { DESTROY, fail, json, WRITE } from "./tool.ts";

// ---------- box specs -------------------------------------------------------------

// Turn what the agent wrote into a box spec for [v8 max_assistant.bridge.js]. All
// tokenising happens here (testable), so v8 only applies atoms:
//   object          → newdefault(x, y, ...atoms)          atoms[0] = classname
//   message/comment → newdefault(x, y, box) + set ...atoms ("," ";" are atoms)
// `box` may be given explicitly; with `null`, text starting with "message " /
// "msg " / "comment " is that box type (a redundant prefix is dropped too).

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;
const PREFIX = /^(message|msg|comment)\b\s*/;

export function toAtoms(text: string, splitPunctuation: boolean): Atom[] {
	const spaced = splitPunctuation ? text.replace(/([,;])/g, " $1 ") : text;
	// Control characters separate too: a NUL would end the name of an object for Max, not for `refusal`.
	return spaced
		.split(/[\s\p{Cc}]+/u)
		.filter(Boolean)
		.map((t) => (NUMBER.test(t) ? Number(t) : t));
}

function kindOf(prefix: string): BoxKind {
	return prefix === "comment" ? "comment" : "message";
}

export function toBoxSpec(text: string, box: BoxKind | null): BoxSpec {
	let content = text.trim();
	const m = PREFIX.exec(content);
	const kind = box ?? (m?.[1] ? kindOf(m[1]) : "object");
	if (kind === "object") return { box: kind, atoms: toAtoms(content, false), text: content };
	if (m?.[1] && kindOf(m[1]) === kind) content = content.slice(m[0].length);
	return { box: kind, atoms: toAtoms(content, true), text: content };
}

// ---------- safety ----------------------------------------------------------------

// What the model may not put into the user's patch: objects that run
// arbitrary code inside Max. The model acts on text it did not write (a patch,
// a console line, a web page), so such an object has to be added by the user.
// The user may allow node.script and v8 with the scripts of the project
// (project-scripts.ts).

// Each entry with the digest of its reference page (Max 9.2, C74/docs/refpages
// and C74/packages/Node for Max/docs/refpages).
const RUNS_CODE = new Set([
	"js", // Execute Javascript (Legacy Engine)
	"jsui", // Javascript user interfaces and graphics (Legacy Engine)
	"v8", // Execute Javascript (Modern Engine)
	"v8ui", // Javascript user interfaces and graphics (Modern Engine)
	"v8.codebox", // Execute Javascript (Modern Engine)
	"jstrigger", // Execute Javascript instructions sequentially
	"node.script", // Control a local Node.js process from Max
	"node.codebox", // Control a local Node.js process from Max
	"mxj", // Execute Java in Max
	"mxj~", // Java in MSP
	"jit.gl.lua", // Script OpenGL and Jitter with Lua.
]);

// The object a box asks for, "" for a message or a comment. Lower-cased as a precaution: externals are files, and the
// default macOS file system ignores case. Without what Max may read in its own way: "js" or js, may be js to it.
function objectName(spec: BoxSpec): string {
	const name = spec.box === "object" ? String(spec.atoms[0] ?? "") : "";
	return name.replace(/["\\]|[,;].*/g, "").toLowerCase();
}

/** Why the model may not create this box, or `null` when it may: without the user's switch, or for an object it does not cover. */
export function refusal(spec: BoxSpec): string | null {
	const name = objectName(spec);
	if (!RUNS_CODE.has(name)) return null;
	const refused = `"${name}" runs code inside Max, so the assistant does not create it. Ask the user to add this object to the patch by hand.`;
	return scriptObject(name)
		? `${refused} Or the user can allow scripts of the patch's project: MAX_ALLOW_SCRIPTS=1 in the environment of this MCP server.`
		: refused;
}

/** The same for several boxes, with the user's switch. The bridge is asked for the files of the patch only when a box depends on them. */
export async function refusals(
	infoPath: string,
	specs: BoxSpec[],
	scriptsAllowed: boolean,
): Promise<(string | null)[]> {
	const allowedObject = (spec: BoxSpec) => (scriptsAllowed ? scriptObject(objectName(spec)) : null);
	const files = specs.some(allowedObject) ? await callBridge(infoPath, "get_files", {}) : null;
	return specs.map((spec) => {
		const object = allowedObject(spec);
		if (object === null || files === null) return refusal(spec);
		return files.ok ? scriptRefusal(object, spec, files, VOLUMES) : files.error;
	});
}

// ---------- layout ----------------------------------------------------------------

// Auto-layout for create_patch_fragment: objects with `null` x/y are placed
// top-to-bottom by signal flow (depth = longest path from a source) and
// left-to-right within a row, below whatever is already in the patch.

interface Placeable {
	name: string;
	x: number | null;
	y: number | null;
}
interface Edge {
	from: string;
	to: string;
}

const COL = 150;
const ROW = 50;
const MARGIN = 40;

export function originBelow(ctx: PatchContext): { x: number; y: number } {
	if (ctx.boxes.length === 0) return { x: MARGIN, y: MARGIN };
	const x = Math.min(...ctx.boxes.map((b) => b.rect[0]));
	const bottom = Math.max(...ctx.boxes.map((b) => b.rect[1] + b.rect[3]));
	return { x: Math.max(x, MARGIN), y: bottom + MARGIN };
}

export function layout<T extends Placeable>(
	objects: T[],
	edges: Edge[],
	origin: { x: number; y: number },
): (Omit<T, "x" | "y"> & { x: number; y: number })[] {
	const names = new Set(objects.map((o) => o.name));
	const local = edges.filter((e) => names.has(e.from) && names.has(e.to) && e.from !== e.to);

	// longest-path depth, bounded to tolerate cycles
	const depth = new Map(objects.map((o) => [o.name, 0]));
	for (let pass = 0; pass < objects.length; pass++) {
		let changed = false;
		for (const e of local) {
			const d = (depth.get(e.from) ?? 0) + 1;
			if (d > (depth.get(e.to) ?? 0) && d < objects.length) {
				depth.set(e.to, d);
				changed = true;
			}
		}
		if (!changed) break;
	}

	const colInRow = new Map<number, number>();
	return objects.map((o) => {
		const d = depth.get(o.name) ?? 0;
		const col = colInRow.get(d) ?? 0;
		colInRow.set(d, col + 1);
		return {
			...o,
			x: o.x ?? origin.x + col * COL,
			y: o.y ?? origin.y + d * ROW,
		};
	});
}

// ---------- port hints ------------------------------------------------------------

// Help for the model when Max refuses a patchcord: the ports the two objects
// have according to their reference pages. Port counts can't be read from a
// live patch, so this is the nearest thing to the truth we can show.

/** Documented ports by object class: outlets of cord sources, inlets of cord destinations. */
interface PortHints {
	outlets: Record<string, Port[]>;
	inlets: Record<string, Port[]>;
	note: string;
}

const NOTE =
	"Ports as documented for the object's defaults. Objects whose ports depend on their arguments (pack, route, trigger…) may have more or fewer.";

/**
 * Hints for cords (by box id) that could not be made. A cord counts only when
 * both its boxes are in the patch — otherwise a missing object is the problem,
 * not a port. `null` when there is nothing to show.
 */
export function portHints(
	cords: Connection[],
	ctx: PatchContext,
	reference: (name: string) => RefSummary | null,
): PortHints | null {
	const classOf = new Map(ctx.boxes.map((b) => [b.id, className(b)]));
	const outlets: Record<string, Port[]> = {};
	const inlets: Record<string, Port[]> = {};
	for (const cord of cords) {
		const from = classOf.get(cord.from) ?? null;
		const to = classOf.get(cord.to) ?? null;
		if (from === null || to === null) continue;
		const source = reference(from);
		const destination = reference(to);
		if (source) outlets[from] = source.outlets;
		if (destination) inlets[to] = destination.inlets;
	}
	const found = Object.keys(outlets).length + Object.keys(inlets).length;
	return found ? { outlets, inlets, note: NOTE } : null;
}

// ---------- fragment report -------------------------------------------------------

// The answer of create_patch_fragment: what the bridge built, everything that
// failed (including boxes refused before they reached Max), and port hints for
// the refused patchcords.

interface FragmentReport {
	objects: { name: string; id: string }[];
	connected: number;
	failed: FragmentFailures;
	ports: PortHints | null;
}

export function fragmentReport(
	result: BridgeCommands["create_fragment"]["result"],
	refused: FailedObject[],
	reference: (name: string) => RefSummary | null,
): FragmentReport {
	// Failed cords name their ends as the fragment did: a local name or an existing id.
	const created = new Map(result.objects.map((o) => [o.name, o.id]));
	const idOf = (ref: string) => created.get(ref) ?? ref;
	const cords = result.failed.connections.map((c) => ({ ...c, from: idOf(c.from), to: idOf(c.to) }));
	return {
		objects: result.objects,
		connected: result.connected,
		failed: { objects: [...refused, ...result.failed.objects], connections: result.failed.connections },
		ports: portHints(cords, result.context, reference),
	};
}

// ---------- bridge calls ----------------------------------------------------------

// Mutating bridge command → its result + patch warnings (no full context dump).
async function mutate<K extends BridgeMutation>(type: K, params: BridgeCommands[K]["params"]): Promise<CallToolResult> {
	const reply = await callBridge(BRIDGE_INFO, type, params);
	if (!reply.ok) return fail(reply.error, null);
	const { ok: _ok, context, ...result } = reply;
	return json({ ok: true, ...result, ...warningsOf(context) });
}

// What create_fragment answers when asked for nothing; said here so that the
// bridge isn't called and doesn't open a patcher for a fragment of refused boxes.
const NOTHING_BUILT: BridgeReply<"create_fragment"> = {
	ok: true,
	objects: [],
	connected: 0,
	failed: { objects: [], connections: [] },
	context: EMPTY_PATCH,
};

async function createFragment(
	objects: (BoxSpec & { name: string; x: number | null; y: number | null })[],
	connections: Connection[],
): Promise<BridgeReply<"create_fragment">> {
	// Extra round trip only to place new boxes below what's already there.
	const live = await callBridge(BRIDGE_INFO, "get_context", {});
	const placed = layout(objects, connections, originBelow(live.ok ? live.context : EMPTY_PATCH));
	return callBridge(BRIDGE_INFO, "create_fragment", { objects: placed, connections });
}

// ---------- tools -----------------------------------------------------------------

const BOX = z
	.enum(["object", "message", "comment"])
	.optional()
	.describe("object (default) | message (message box; text = content, commas allowed) | comment");
const PORT = z.number().int().nonnegative();
const CORD = z.object({
	from: z.string().describe("Source object id"),
	outlet: PORT,
	to: z.string().describe("Destination object id"),
	inlet: PORT,
});

export function registerEditingTools(server: McpServer): void {
	server.registerTool(
		"create_patch_fragment",
		{
			title: "Build patch fragment",
			description:
				"Create several boxes and patchcords in ONE call. Each box has a local `name` (becomes its id, usable in `connections`); connections may also use existing ids. Omit x/y for auto-layout by signal flow below existing objects. Items that fail are listed in `failed` (the rest is built), with the documented `ports` of objects whose patchcord Max refused.",
			inputSchema: z.object({
				objects: z
					.array(
						z.object({
							name: z.string().describe("Local name, e.g. 'osc'"),
							text: z.string().describe("Object text 'cycle~ 440', or message/comment content"),
							box: BOX,
							x: z.number().optional(),
							y: z.number().optional(),
						}),
					)
					.min(1),
				connections: z.array(CORD).default([]),
			}),
			annotations: WRITE,
		},
		async ({ objects, connections }) => {
			const boxes = objects.map((o) => ({
				name: o.name,
				x: o.x ?? null,
				y: o.y ?? null,
				...toBoxSpec(o.text, o.box ?? null),
			}));
			const errors = await refusals(BRIDGE_INFO, boxes, SCRIPTS_ALLOWED);
			const checked = boxes.map((box, i) => ({ box, error: errors[i] ?? null }));
			const refused = checked.flatMap(({ box, error }) => (error === null ? [] : [{ name: box.name, error }]));
			const allowed = checked.flatMap(({ box, error }) => (error === null ? [box] : []));
			const reply = allowed.length || connections.length ? await createFragment(allowed, connections) : NOTHING_BUILT;
			if (!reply.ok) return fail(reply.error, null);
			const { ports, ...report } = fragmentReport(reply, refused, reference);
			const body = { ...report, ...(ports ? { ports } : null), ...warningsOf(reply.context) };
			const failures = report.failed.objects.length + report.failed.connections.length;
			return failures ? fail(`${failures} item(s) failed — see failed`, body) : json({ ok: true, ...body });
		},
	);

	server.registerTool(
		"create_object",
		{
			title: "Create box",
			description: "Create one box at x/y. For several boxes use create_patch_fragment.",
			inputSchema: z.object({
				text: z.string().describe("Object text 'cycle~ 440', or message/comment content"),
				box: BOX,
				x: z.number(),
				y: z.number(),
				varname: z.string().optional().describe("Unique name → the object's id"),
			}),
			annotations: WRITE,
		},
		async ({ text, box = null, x, y, varname = null }) => {
			const spec = toBoxSpec(text, box);
			if (spec.box === "object" && spec.atoms.length === 0) return fail("empty text", null);
			const [refused = null] = await refusals(BRIDGE_INFO, [spec], SCRIPTS_ALLOWED);
			if (refused !== null) return fail(refused, null);
			return mutate("create_object", { ...spec, x, y, varname });
		},
	);

	server.registerTool(
		"connect_objects",
		{
			title: "Connect",
			description:
				"Add a patchcord from:outlet → to:inlet (same shape as `connections` in the patch). If Max refuses it, the error lists the documented `ports` of both objects.",
			inputSchema: CORD,
			annotations: WRITE,
		},
		async (cord) => {
			const reply = await callBridge(BRIDGE_INFO, "connect_objects", cord);
			if (reply.ok) return json({ ok: true, ...warningsOf(reply.context) });
			// A failed reply carries no snapshot: read the patch to see whether both ends exist.
			const live = await callBridge(BRIDGE_INFO, "get_context", {});
			const ports = live.ok ? portHints([cord], live.context, reference) : null;
			return fail(reply.error, ports ? { ports } : null);
		},
	);

	server.registerTool(
		"disconnect_objects",
		{
			title: "Disconnect",
			description: "Remove the patchcord from:outlet → to:inlet (objects stay).",
			inputSchema: CORD,
			annotations: DESTROY,
		},
		async (p) => mutate("disconnect_objects", p),
	);

	server.registerTool(
		"delete_object",
		{
			title: "Delete box",
			description: "Delete a box and its patchcords.",
			inputSchema: z.object({ id: z.string() }),
			annotations: DESTROY,
		},
		async (p) => mutate("delete_object", p),
	);
}
