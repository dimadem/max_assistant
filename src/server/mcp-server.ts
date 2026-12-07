/**
 * MCP server for building Max/MSP patches (SDK v2, serves 2025-11-25 and
 * 2026-07-28 clients via serveStdio).
 *
 * Tools talk to the running Max assistant through the local HTTP bridge
 * (.bridge.json). Docs tools read Max.app's reference pages and User Guide.
 * Resources: max://patch/current, max://object/{name}. Prompts: build_patch,
 * explain_patch, debug_patch.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { type CallToolResult, McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import type { BoxSpec, BridgeCommands, BridgeMutation, BridgeReply } from "../shared/bridge-contract.ts";
import { packageRoot } from "../shared/package-root.ts";
import { type Connection, convertMaxpat, EMPTY_PATCH, type PatchContext, type RawMaxpat } from "../shared/patch.ts";
import { audioReport } from "./audio.ts";
import { toBoxSpec } from "./box-spec.ts";
import { callBridge } from "./bridge-client.ts";
import { consoleReport } from "./console.ts";
import { fragmentReport } from "./fragment.ts";
import { readGuide, searchGuide } from "./guide.ts";
import { layout, originBelow } from "./layout.ts";
import { findHelpPatch, findRefpage, getIndex, MAX_REFPAGES, USERGUIDE_DB } from "./max-docs.ts";
import { type RefSummary, refpageItem, searchIndex, summarizeRefpage } from "./object-index.ts";
import { checkPatch } from "./patch-checks.ts";
import { portHints } from "./port-hints.ts";
import { refusal } from "./safety.ts";

// Built: <root>/code/mcp-server.js. Run from source: <root>/src/server/mcp-server.ts.
const PROJECT_ROOT = packageRoot(dirname(fileURLToPath(import.meta.url)));
// Overridable for tests so they never touch the live bridge file.
const BRIDGE_INFO = process.env["MAX_BRIDGE_INFO"] ?? join(PROJECT_ROOT, ".bridge.json");

// ---------- result helpers ---------------------------------------------------

const json = (data: unknown): CallToolResult => ({
	content: [{ type: "text", text: JSON.stringify(data) }],
});

// `data` (or null) rides along with the error so the model sees what did succeed.
const fail = (message: string, data: Record<string, unknown> | null): CallToolResult => ({
	content: [{ type: "text", text: data ? JSON.stringify({ error: message, ...data }) : message }],
	isError: true,
});

function warningsOf(ctx: PatchContext): { warnings: string[] } | null {
	const warnings = checkPatch(ctx);
	return warnings.length ? { warnings } : null;
}

// The patch as the model sees it. Fields that carry nothing (null port counts,
// unselected, not a subpatcher, no warnings) are left out to keep the answer short.
function describePatch(ctx: PatchContext, show: { path: boolean; rect: boolean; warnings: boolean }) {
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

const FULL = { path: true, rect: true, warnings: true } as const;

async function liveContext() {
	return callBridge(BRIDGE_INFO, "get_context", {});
}

// Read the live patch, or fail the tool call with the bridge error.
async function withContext(
	fn: (ctx: PatchContext, note: string | null) => CallToolResult | Promise<CallToolResult>,
): Promise<CallToolResult> {
	const reply = await liveContext();
	return reply.ok ? fn(reply.context, reply.note) : fail(reply.error, null);
}

// Mutating bridge command → its result + patch warnings (no full context dump).
async function mutate<K extends BridgeMutation>(type: K, params: BridgeCommands[K]["params"]): Promise<CallToolResult> {
	const reply = await callBridge(BRIDGE_INFO, type, params);
	if (!reply.ok) return fail(reply.error, null);
	const { ok: _ok, context, ...result } = reply;
	return json({ ok: true, ...result, ...warningsOf(context) });
}

// open_subpatcher / close_subpatcher → the level arrived at, as get_patch_context shows it.
async function navigate<K extends "open_subpatcher" | "close_subpatcher">(
	type: K,
	params: BridgeCommands[K]["params"],
): Promise<CallToolResult> {
	const reply = await callBridge(BRIDGE_INFO, type, params);
	return reply.ok ? json(describePatch(reply.context, FULL)) : fail(reply.error, null);
}

// list_patches / select_patch → the open patches, the target marked.
async function patches<K extends "list_patches" | "select_patch">(
	type: K,
	params: BridgeCommands[K]["params"],
): Promise<CallToolResult> {
	const reply = await callBridge(BRIDGE_INFO, type, params);
	return reply.ok ? json({ patches: reply.patches }) : fail(reply.error, null);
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
	const live = await liveContext();
	const placed = layout(objects, connections, originBelow(live.ok ? live.context : EMPTY_PATCH));
	return callBridge(BRIDGE_INFO, "create_fragment", { objects: placed, connections });
}

function reference(name: string): RefSummary | null {
	const xml = findRefpage(name);
	return xml ? summarizeRefpage(xml) : null;
}

// ---------- schemas ------------------------------------------------------------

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
const GUIDE_PAGE_CHARS = 8000;
const bare = (cannot: string) =>
	`This bridge can't ${cannot}: it is a bare [v8 max_assistant.bridge.js]. Use the [max_assistant.bridge] abstraction instead (Extras > Max Assistant Bridge / Chat, or [max_assistant.bridge http] in the patch).`;
const NO_CONSOLE = bare("read the Max console");
const NO_AUDIO = bare("measure audio or switch it");
const CUT_SHORT =
	"The measurement was cut short: audio was switched, or another client used the meters, before it was over. Measure again.";
// Max turns audio on or off about 0.1 s after it is asked (Max 9.2): how long set_audio waits for it.
const AUDIO_SWITCH = { tries: 20, everyMs: 100 } as const;

const READ = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const DESTROY = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;

const INSTRUCTIONS = `Build and inspect Max/MSP patches in the user's running Max.

Selection: objects the user selected in Max are listed in get_patch_context → \`selection\`. "this / these / the selected / выделенное" refers to them; build around or modify them.

Workflow
1. get_patch_context — which patch you edit (\`patch\`) and the subpatcher you are in (\`path\`), objects, connections (by id), warnings.
2. Unknown object → search_objects. How-to / idioms (line~ envelopes, poly~, pattr, MC…) → search_guide + read_guide.
3. Before using inlets, modes, attributes or arguments → get_object_docs (pass \`item\` for the full text of one message/attribute, e.g. mode lists). get_object_help shows a working example. Never guess.
4. Build with create_patch_fragment (many boxes + cords in one call; omit x/y for auto-layout below existing objects). Fix with connect/disconnect/delete.
5. Read \`warnings\` in every result (signal feedback loops, invalid objects) and fix them. After building, get_console shows what Max printed (errors such as a bad attribute or argument).
6. Sound: you can't hear, but measure_audio meters what Max sends to the audio output (peak and RMS of channels 1–2 — level only, not pitch or timbre). set_audio(on: true) makes sound on the user's speakers: tell the user first, keep levels low (e.g. '*~ 0.1' before dac~), measure, then set_audio(on: false) unless the user wants it on.

Patches: edits go to the patch window the user focused last; list_patches shows the open ones and select_patch locks edits to one.
Subpatchers: a box with \`subpatcher: true\` ('p name') is entered with open_subpatcher and left with close_subpatcher; in between every tool works on that level. Create one with the text 'p name'; 'inlet' / 'outlet' objects inside it become its ports.

Known Max 9.2 scripting quirk: 'flonum' is created as an INTEGER number box (can't output 0.5). For float control use message boxes ('0.5'), live.dial, or slider → scale.
Boxes: object text like 'cycle~ 440'; message boxes use box:'message' with the literal content ('1 10, 0 500'); comments box:'comment'. Hand-typed message boxes read back with empty text.
Ids: varnames or stable obj-<n>. Ports are 0-indexed from the left; the live patch doesn't expose port counts, so take them from get_object_docs. Every patchcord is verified: if Max refused one, the error carries the documented \`ports\` of the two objects. Signal objects end with ~; ezdac~/dac~ inlets are left/right.
Objects that run code (js, v8, node.script, mxj, jit.gl.lua…) are refused: ask the user to add them by hand.`;

// ---------- server ---------------------------------------------------------------

function createServer(): McpServer {
	const server = new McpServer({ name: "max-msp", title: "Max/MSP", version: "3.0.0" }, { instructions: INSTRUCTIONS });

	// --- reading the patch ---

	server.registerTool(
		"get_patch_context",
		{
			title: "Read patch",
			description:
				"The live patch being edited: `patch` (window title), `path` (the subpatchers entered, empty at the top level), objects (id, maxclass, text, rect [x,y,w,h], `subpatcher: true` when open_subpatcher can enter it), connections {from, outlet, to, inlet} and warnings. Inlet/outlet counts aren't available live — see get_object_docs. Call first.",
			inputSchema: z.object({}),
			annotations: READ,
		},
		async () => withContext((ctx, note) => json({ ...describePatch(ctx, FULL), ...(note ? { note } : {}) })),
	);

	server.registerTool(
		"get_object_connections",
		{
			title: "Object connections",
			description: "Inputs and outputs of one object by id.",
			inputSchema: z.object({ id: z.string().describe("Object id from get_patch_context") }),
			annotations: READ,
		},
		async ({ id }) =>
			withContext((ctx) => {
				const p = describePatch(ctx, { path: false, rect: true, warnings: false });
				const obj = p.objects.find((o) => o.id === id);
				if (!obj) return fail(`Object "${id}" not found. Ids: ${p.objects.map((o) => o.id).join(", ")}`, null);
				return json({
					object: obj,
					inputs: p.connections.filter((c) => c.to === id),
					outputs: p.connections.filter((c) => c.from === id),
				});
			}),
	);

	server.registerTool(
		"get_console",
		{
			title: "Read Max console",
			description:
				"Lines Max printed to its console (the Max window): `kind` (error | message — warnings and plain posts are both `message`), `source` (the object that printed it) and `text`. Returns `next`: pass it as `after` to get only newer lines. Not captured: anything a [v8] object prints, its JavaScript errors included.",
			inputSchema: z.object({
				after: z.number().int().nonnegative().default(0).describe("`next` from the previous call; 0 = everything kept"),
				errors_only: z.boolean().default(false),
			}),
			annotations: READ,
		},
		async ({ after, errors_only }) => {
			const reply = await callBridge(BRIDGE_INFO, "get_console", { after });
			if (!reply.ok) return fail(reply.error, null);
			const report = consoleReport(reply, errors_only);
			return report ? json(report) : fail(NO_CONSOLE, null);
		},
	);

	// --- audio ---

	server.registerTool(
		"measure_audio",
		{
			title: "Measure audio output",
			description:
				"Meter what Max sends to channels 1 and 2 of the audio output for `seconds`: per channel `peak` and `rms` (linear, 1.0 = full scale) with `peak_dbfs` / `rms_dbfs` (null = silence), `dsp` (false: audio is off, nothing measured) and `findings` (audio off, silent, clipping, one channel silent). Level only: it says nothing about pitch or timbre. Never turns audio on — see set_audio.",
			inputSchema: z.object({ seconds: z.number().min(0.2).max(5).default(1).describe("How long to measure") }),
			annotations: READ,
		},
		async (p) => {
			// The bridge answers at once: the first call starts the reading, the second reads it.
			let reply = await callBridge(BRIDGE_INFO, "measure_audio", p);
			if (reply.ok && reply.dsp) {
				await sleep(p.seconds * 1000);
				reply = await callBridge(BRIDGE_INFO, "measure_audio", p);
				if (reply.ok && reply.dsp && reply.seconds === 0) return fail(CUT_SHORT, null);
			}
			if (!reply.ok) return fail(reply.error, null);
			const report = audioReport(reply);
			return report ? json(report) : fail(NO_AUDIO, null);
		},
	);

	server.registerTool(
		"set_audio",
		{
			title: "Audio on/off",
			description:
				"Turn Max's audio (DSP) on or off; returns `dsp`, the state Max is in afterwards. Turning it on makes sound on the user's speakers: tell the user first, keep levels low (e.g. '*~ 0.1' before dac~), check with measure_audio, and turn it off again unless the user wants it on.",
			inputSchema: z.object({ on: z.boolean() }),
			annotations: WRITE,
		},
		async ({ on }) => {
			let state = await callBridge(BRIDGE_INFO, "get_audio", {});
			if (state.ok && state.metering && state.dsp !== on) {
				const asked = await callBridge(BRIDGE_INFO, "set_audio", { on });
				if (!asked.ok) return fail(asked.error, null);
				for (let i = 0; i < AUDIO_SWITCH.tries && state.ok && state.dsp !== on; i++) {
					await sleep(AUDIO_SWITCH.everyMs);
					state = await callBridge(BRIDGE_INFO, "get_audio", {});
				}
			}
			if (!state.ok) return fail(state.error, null);
			return state.metering ? json({ dsp: state.dsp }) : fail(NO_AUDIO, null);
		},
	);

	// --- choosing the patch and the level ---

	server.registerTool(
		"list_patches",
		{
			title: "Open patches",
			description:
				"Patcher windows open in Max that can be edited: `title`, and `target: true` for the one edits go to. A patch opened while Max was in the background shows up once Max has been in front.",
			inputSchema: z.object({}),
			annotations: READ,
		},
		async () => patches("list_patches", {}),
	);

	server.registerTool(
		"select_patch",
		{
			title: "Choose patch",
			description:
				"Lock edits to the open patch with this `title` (from list_patches) instead of the window the user focused last; null goes back to following focus. Returns the open patches.",
			inputSchema: z.object({ title: z.string().nullable().describe("Exact title from list_patches, or null") }),
			annotations: WRITE,
		},
		async (p) => patches("select_patch", p),
	);

	server.registerTool(
		"open_subpatcher",
		{
			title: "Enter subpatcher",
			description:
				"Go into a subpatcher box (`subpatcher: true`) of the current level. Every tool then reads and edits that level until close_subpatcher. Returns the level, as get_patch_context does.",
			inputSchema: z.object({ id: z.string().describe("Id of the subpatcher box") }),
			annotations: WRITE,
		},
		async (p) => navigate("open_subpatcher", p),
	);

	server.registerTool(
		"close_subpatcher",
		{
			title: "Leave subpatcher",
			description: "Go up one level. Returns that level, as get_patch_context does.",
			inputSchema: z.object({}),
			annotations: WRITE,
		},
		async () => navigate("close_subpatcher", {}),
	);

	// --- documentation ---

	server.registerTool(
		"search_objects",
		{
			title: "Find objects",
			description:
				"Search all Max/MSP/Jitter objects by what they do ('delay line', 'lowpass filter', 'midi note in'). Returns name, category, digest, tags, related objects.",
			inputSchema: z.object({
				query: z.string().describe("English keywords"),
				limit: z.number().int().min(1).max(50).default(12),
			}),
			annotations: READ,
		},
		async ({ query, limit }) => {
			const index = getIndex();
			if (index.length === 0) return fail(`Reference pages not found at ${MAX_REFPAGES}`, null);
			const hits = searchIndex(index, query, limit).map((e) => ({
				name: e.name,
				category: e.category,
				digest: e.digest,
				tags: e.tags.slice(0, 6),
				seealso: e.seealso.slice(0, 5),
			}));
			return hits.length ? json(hits) : fail(`No objects matched "${query}". Try other words or search_guide.`, null);
		},
	);

	server.registerTool(
		"get_object_docs",
		{
			title: "Object reference",
			description:
				"Reference for an object: digest, inlets, outlets, arguments, messages and attributes (one-line digests). Pass `item` (a message, attribute or argument name, e.g. 'mode') for its full description.",
			inputSchema: z.object({
				name: z.string().describe("Object name, e.g. 'cycle~', 'route', 'filtergraph~'"),
				item: z.string().optional().describe("Message/attribute/argument to expand"),
			}),
			annotations: READ,
		},
		async ({ name, item = null }) => {
			const xml = findRefpage(name);
			if (!xml) return fail(`No reference page for "${name}". Check the name with search_objects.`, null);
			if (item) {
				const text = refpageItem(xml, item);
				return text ? json({ name, item, text }) : fail(`"${name}" has no message/attribute/argument "${item}"`, null);
			}
			return json(summarizeRefpage(xml));
		},
	);

	server.registerTool(
		"get_object_help",
		{
			title: "Object help patch",
			description: "The object's help patch (.maxhelp) as objects + connections — a working usage example.",
			inputSchema: z.object({ name: z.string().describe("Object name, e.g. 'line~'") }),
			annotations: READ,
		},
		async ({ name }) => {
			const path = findHelpPatch(name);
			if (!path) return fail(`No help patch found for "${name}"`, null);
			try {
				const raw: RawMaxpat = JSON.parse(readFileSync(path, "utf-8"));
				return json({ path, ...describePatch(convertMaxpat(raw), { path: false, rect: false, warnings: true }) });
			} catch (e) {
				return fail(`Failed to read ${path}: ${e instanceof Error ? e.message : e}`, null);
			}
		},
	);

	server.registerTool(
		"search_guide",
		{
			title: "Search User Guide",
			description:
				"Full-text search of the Max User Guide shipped with Max (messages, MSP, polyphony, MC, gen, javascript, pattr, presets…). Returns page paths + snippets; then read_guide.",
			inputSchema: z.object({
				query: z.string().describe("English keywords, e.g. 'line~ envelope'"),
				limit: z.number().int().min(1).max(20).default(8),
			}),
			annotations: READ,
		},
		async ({ query, limit }) => {
			const hits = searchGuide(USERGUIDE_DB, query, limit);
			if (hits === null) return fail(`User Guide database not found at ${USERGUIDE_DB}`, null);
			return hits.length ? json(hits) : fail(`Nothing in the User Guide matched "${query}"`, null);
		},
	);

	server.registerTool(
		"read_guide",
		{
			title: "Read User Guide page",
			description: "Read a User Guide page (path from search_guide). Long pages are cut to ~8000 chars around `focus`.",
			inputSchema: z.object({
				path: z.string().describe("e.g. '/messages'"),
				focus: z.string().optional().describe("Word/phrase to centre on"),
			}),
			annotations: READ,
		},
		async ({ path, focus = null }) => {
			const page = readGuide(USERGUIDE_DB, path, focus, GUIDE_PAGE_CHARS);
			return page ? json(page) : fail(`No User Guide page "${path}"`, null);
		},
	);

	// --- editing ---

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
			const boxes = objects.map((o) => {
				const box = { name: o.name, x: o.x ?? null, y: o.y ?? null, ...toBoxSpec(o.text, o.box ?? null) };
				return { box, error: refusal(box) };
			});
			const refused = boxes.flatMap(({ box, error }) => (error === null ? [] : [{ name: box.name, error }]));
			const allowed = boxes.flatMap(({ box, error }) => (error === null ? [box] : []));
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
			const refused = refusal(spec);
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
			const live = await liveContext();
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

	// --- resources ---

	server.registerResource(
		"current-patch",
		"max://patch/current",
		{
			title: "Current Max patch",
			description: "Live snapshot of the patch the assistant edits",
			mimeType: "application/json",
		},
		async (uri) => {
			const live = await liveContext();
			const text = JSON.stringify(live.ok ? describePatch(live.context, FULL) : { error: live.error });
			return { contents: [{ uri: uri.href, mimeType: "application/json", text }] };
		},
	);

	server.registerResource(
		"object-reference",
		new ResourceTemplate("max://object/{name}", {
			list: undefined,
			complete: {
				name: (value) =>
					getIndex()
						.map((e) => e.name)
						.filter((n) => n.startsWith(value))
						.slice(0, 50),
			},
		}),
		{
			title: "Max object reference",
			description: "Compact reference page of a Max object",
			mimeType: "application/json",
		},
		async (uri, { name }) => {
			const summary = reference(String(name));
			return {
				contents: [
					{
						uri: uri.href,
						mimeType: "application/json",
						text: JSON.stringify(summary ?? { error: `no reference page for ${name}` }),
					},
				],
			};
		},
	);

	// --- prompts ---

	const userPrompt = (text: string) => ({
		messages: [{ role: "user" as const, content: { type: "text" as const, text } }],
	});

	server.registerPrompt(
		"build_patch",
		{
			title: "Build a patch",
			description: "Build something in the current Max patch",
			argsSchema: z.object({ description: z.string().describe("What to build, e.g. 'a 3-band EQ on adc~'") }),
		},
		({ description }) =>
			userPrompt(
				`In my current Max patch, build: ${description}\n\nRead the patch first, look up every object you're unsure about (search_objects / get_object_docs / search_guide), build it with create_patch_fragment, fix all warnings, then tell me how to test it.`,
			),
	);

	server.registerPrompt(
		"explain_patch",
		{ title: "Explain this patch", description: "Explain what the current Max patch does" },
		() =>
			userPrompt(
				"Explain what my current Max patch does: signal/message flow from inputs to outputs, the role of each part, and anything that looks unfinished. Use get_patch_context and get_object_docs where needed.",
			),
	);

	server.registerPrompt(
		"debug_patch",
		{ title: "Find problems", description: "Find and fix problems in the current Max patch" },
		() =>
			userPrompt(
				"Find problems in my current Max patch: warnings, invalid objects, unconnected inlets that need input, wrong inlet usage, gain staging (e.g. a *~ multiplied by 0), missing ezdac~/dac~. List them, then fix the clear ones and ask before anything ambiguous.",
			),
	);

	return server;
}

serveStdio(createServer);
