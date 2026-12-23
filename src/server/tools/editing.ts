/**
 * Tools that edit the patch: create boxes and cords, connect, disconnect,
 * delete. Here what the agent writes becomes a box spec; which boxes it may
 * not create is in code-objects.ts.
 */

import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { BoxKind, BoxSpec, BridgeCommands, FailedObject } from "../../shared/bridge-contract.ts";
import type { Bridge } from "../bridge-client.ts";
import { refusals } from "../code-objects.ts";
import { reference } from "../max-docs.ts";
import type { RefSummary } from "../object-index.ts";
import { describeEdit } from "../patch-view.ts";
import { type PortHints, portHints } from "../port-hints.ts";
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

// ---------- answers ---------------------------------------------------------------

// A change of what is there, answered with where that was.
async function change<K extends "disconnect_objects" | "delete_object">(
	bridge: Bridge,
	type: K,
	params: BridgeCommands[K]["params"],
): Promise<CallToolResult> {
	const reply = await bridge.call(type, params);
	return reply.ok ? json(describeEdit(reply.context)) : fail(reply.error, null);
}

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

export function registerEditingTools(server: McpServer, bridge: Bridge): void {
	server.registerTool(
		"create_objects",
		{
			title: "Create boxes",
			description:
				"Create boxes and patchcords in ONE call. A box is called by its `name` in `connections`, and that becomes its id (with a number added when it is taken: the ids are in the answer); connections may also use existing ids. Omit x/y for auto-layout by signal flow below existing objects. The answer names the `patch` and the `level` in it that it all went to. Items that fail are listed in `failed` (the rest is built), with the documented `ports` of objects whose patchcord Max refused.",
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
			const errors = await refusals(bridge, boxes);
			const checked = boxes.map((box, i) => ({ box, error: errors[i] ?? null }));
			const refused = checked.flatMap(({ box, error }) => (error === null ? [] : [{ name: box.name, error }]));
			const allowed = checked.flatMap(({ box, error }) => (error === null ? [box] : []));
			// The bridge would open a patch for nothing.
			if (allowed.length + connections.length === 0) return someFailed({ objects: refused, connections: [] }, {});
			const reply = await bridge.call("create_objects", { objects: allowed, connections });
			if (!reply.ok) return fail(reply.error, null);
			const { ports, failed, ...built } = creationReport(reply, refused, reference);
			const body = { ...built, ...(ports ? { ports } : null), ...describeEdit(reply.context) };
			return failed.objects.length + failed.connections.length ? someFailed(failed, body) : json({ ...body, failed });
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
			const reply = await bridge.call("connect_objects", cord);
			if (reply.ok) return json(describeEdit(reply.context));
			// A failed reply carries no snapshot: read the patch to see whether both ends exist.
			const live = await bridge.call("get_context", {});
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
		async (cord) => change(bridge, "disconnect_objects", cord),
	);

	server.registerTool(
		"delete_object",
		{
			title: "Delete box",
			description: "Delete a box and its patchcords.",
			inputSchema: z.strictObject({ id: z.string() }),
			annotations: DESTROY,
		},
		async (p) => change(bridge, "delete_object", p),
	);
}
