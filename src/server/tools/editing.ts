/**
 * Tools that edit the patch: create boxes and cords, connect, disconnect,
 * delete. Here what the agent writes becomes a box spec, boxes it may not
 * create are refused, and a refused patchcord is answered with the documented
 * ports of its objects.
 */

import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { BoxKind, BoxSpec, BridgeCommands, FailedObject } from "../../shared/bridge-contract.ts";
import { type Connection, className, type PatchContext } from "../../shared/patch.ts";
import { BRIDGE_INFO, callBridge } from "../bridge-client.ts";
import { reference } from "../max-docs.ts";
import type { Port, RefSummary } from "../object-index.ts";
import { warningsOf } from "../patch-view.ts";
import { VOLUMES } from "../project-files.ts";
import { SCRIPTS_ALLOWED, scriptObject, scriptRefusal } from "../project-scripts.ts";
import { DESTROY, fail, json, WRITE } from "./tool.ts";

// ---------- box specs -------------------------------------------------------------

// `box` may be given explicitly; with `null`, text starting with "message " /
// "msg " / "comment " is that box type (a redundant prefix is dropped too).

const PREFIX = /^(message|msg|comment)\b\s*/;

function kindOf(prefix: string): BoxKind {
	return prefix === "comment" ? "comment" : "message";
}

export function toBoxSpec(text: string, box: BoxKind | null): BoxSpec {
	const content = text.trim();
	const m = PREFIX.exec(content);
	const kind = box ?? (m?.[1] ? kindOf(m[1]) : "object");
	// In the text of an object only plain spaces separate, for Max as for `refusal`: a NUL would end the name for Max alone.
	if (kind === "object") return { box: kind, text: content.replace(/[\s\p{Cc}]/gu, " ").trim() };
	return { box: kind, text: m?.[1] && kindOf(m[1]) === kind ? content.slice(m[0].length) : content };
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
	"newobj", // no object of its own: the box of any of these, given in its `@text`
]);

// The object of this list a box asks for, `null` for any other box. Max takes quotes and backslashes out of a name: "js"
// and \js are js. Whether a quote inside a word ends it is not known, so both readings count. The letter case is folded
// as a precaution, "ſ" to s too: externals are files, and the default macOS file system ignores case.
function codeObject({ box, text }: BoxSpec): string | null {
	if (box !== "object") return null;
	const plain = text.replace(/\\/g, "");
	const names = [plain.replace(/"/g, ""), plain.replace(/"/g, " ")].map((reading) => {
		const [name = ""] = reading.match(/[^\s,;]+/) ?? [];
		return name.toUpperCase().toLowerCase();
	});
	return names.find((name) => RUNS_CODE.has(name)) ?? null;
}

/** Why the model may not create this box, or `null` when it may: without the user's switch, or for an object it does not cover. */
export function refusal(spec: BoxSpec): string | null {
	const name = codeObject(spec);
	if (name === null) return null;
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
	const allowedObject = (spec: BoxSpec) => (scriptsAllowed ? scriptObject(codeObject(spec)) : null);
	const files = specs.some(allowedObject) ? await callBridge(infoPath, "get_files", {}) : null;
	return specs.map((spec) => {
		const object = allowedObject(spec);
		if (object === null || files === null) return refusal(spec);
		return files.ok ? scriptRefusal(object, spec, files, VOLUMES) : files.error;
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

// ---------- answers ---------------------------------------------------------------

/** Where an edit went, and what is wrong there now. */
const placeOf = (context: PatchContext) => ({ patch: context.patch, path: context.path, ...warningsOf(context) });

const done = (context: PatchContext): CallToolResult => json({ ok: true, ...placeOf(context) });

// What create_objects built, everything that failed (including boxes refused
// before they reached Max), and port hints for the refused patchcords.
interface CreationReport extends Omit<BridgeCommands["create_objects"]["result"], "context"> {
	ports: PortHints | null;
}

export function creationReport(
	{ context, ...result }: BridgeCommands["create_objects"]["result"],
	refused: FailedObject[],
	reference: (name: string) => RefSummary | null,
): CreationReport {
	// Failed cords name their ends as the command did: a local name or an existing id.
	const created = new Map(result.objects.map((o) => [o.name, o.id]));
	const idOf = (ref: string) => created.get(ref) ?? ref;
	const cords = result.failed.connections.map((c) => ({ ...c, from: idOf(c.from), to: idOf(c.to) }));
	return {
		objects: result.objects,
		connected: result.connected,
		failed: { objects: [...refused, ...result.failed.objects], connections: result.failed.connections },
		ports: portHints(cords, context, reference),
	};
}

const someFailed = (failed: CreationReport["failed"], data: Record<string, unknown>): CallToolResult =>
	fail(`${failed.objects.length + failed.connections.length} item(s) failed — see failed`, { ...data, failed });

// ---------- tools -----------------------------------------------------------------

const BOX = z
	.enum(["object", "message", "comment"])
	.optional()
	.describe("object (default) | message (message box; text = content, commas allowed) | comment");
const PORT = z.number().int().nonnegative();
const CORD = z.strictObject({
	from: z.string().describe("Source object id"),
	outlet: PORT,
	to: z.string().describe("Destination object id"),
	inlet: PORT,
});

export function registerEditingTools(server: McpServer): void {
	server.registerTool(
		"create_objects",
		{
			title: "Create boxes",
			description:
				"Create boxes and patchcords in ONE call. A box is called by its `name` in `connections`, and that becomes its id (with a number added when it is taken: the ids are in the answer); connections may also use existing ids. Omit x/y for auto-layout by signal flow below existing objects. The answer names the `patch` and the subpatcher `path` it all went to. Items that fail are listed in `failed` (the rest is built), with the documented `ports` of objects whose patchcord Max refused.",
			inputSchema: z.strictObject({
				objects: z
					.array(
						z.strictObject({
							text: z.string().describe("Object text as typed into the box: 'cycle~ 440', or message/comment content"),
							box: BOX,
							name: z.string().optional().describe("Local name, e.g. 'osc'"),
							x: z.number().optional(),
							y: z.number().optional(),
						}),
					)
					.default([]),
				connections: z.array(CORD).default([]),
			}),
			annotations: WRITE,
		},
		async ({ objects, connections }) => {
			if (objects.length + connections.length === 0)
				return fail("Nothing to create: give `objects`, `connections` or both.", null);
			const boxes = objects.map(({ text, box = null, name = null, x = null, y = null }) => ({
				...toBoxSpec(text, box),
				name,
				x,
				y,
			}));
			const errors = await refusals(BRIDGE_INFO, boxes, SCRIPTS_ALLOWED);
			const checked = boxes.map((box, i) => ({ box, error: errors[i] ?? null }));
			const refused = checked.flatMap(({ box, error }) => (error === null ? [] : [{ name: box.name, error }]));
			const allowed = checked.flatMap(({ box, error }) => (error === null ? [box] : []));
			// The bridge would open a patch for nothing.
			if (allowed.length + connections.length === 0) return someFailed({ objects: refused, connections: [] }, {});
			const reply = await callBridge(BRIDGE_INFO, "create_objects", { objects: allowed, connections });
			if (!reply.ok) return fail(reply.error, null);
			const { ports, failed, ...built } = creationReport(reply, refused, reference);
			const body = { ...built, ...(ports ? { ports } : null), ...placeOf(reply.context) };
			return failed.objects.length + failed.connections.length
				? someFailed(failed, body)
				: json({ ok: true, ...body, failed });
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
			if (reply.ok) return done(reply.context);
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
		async (cord) => {
			const reply = await callBridge(BRIDGE_INFO, "disconnect_objects", cord);
			return reply.ok ? done(reply.context) : fail(reply.error, null);
		},
	);

	server.registerTool(
		"delete_object",
		{
			title: "Delete box",
			description: "Delete a box and its patchcords.",
			inputSchema: z.strictObject({ id: z.string() }),
			annotations: DESTROY,
		},
		async ({ id }) => {
			const reply = await callBridge(BRIDGE_INFO, "delete_object", { id });
			return reply.ok ? done(reply.context) : fail(reply.error, null);
		},
	);
}
