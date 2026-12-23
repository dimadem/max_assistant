/**
 * Tools that edit the patch: create boxes and cords, connect, disconnect,
 * delete. Here what the agent writes becomes a box spec; which boxes it may
 * not create is in code-objects.ts.
 */

import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { BoxKind, BoxSpec, BridgeCommands, FailedObject } from "../../shared/bridge-contract.ts";
import type { Connection } from "../../shared/patch.ts";
import type { Bridge } from "../bridge-client.ts";
import { refusals } from "../code-objects.ts";
import { reference } from "../max-docs.ts";
import type { RefSummary } from "../object-index.ts";
import { describeEdit } from "../patch-view.ts";
import { type PortHints, portHints } from "../port-hints.ts";
import { DESTROY, fail, json, WRITE } from "./tool.ts";

// ---------- box specs -------------------------------------------------------------

// With `box` given, the text is what goes into it. With `null`, the word message,
// msg or comment in front, alone or before a space, says the kind of box and is
// taken off: "message.in 3" is an object.

const PREFIX = /^(message|msg|comment)(?:\s+|$)/;

export function toBoxSpec(text: string, box: BoxKind | null): BoxSpec {
	const content = text.trim();
	const [prefix, word] = (box === null ? PREFIX.exec(content) : null) ?? [];
	if (prefix) return { box: word === "comment" ? "comment" : "message", text: content.slice(prefix.length) };
	const kind = box ?? "object";
	// In the text of an object only plain spaces separate, for Max as for `refusal`: a NUL would end the name for Max alone.
	return { box: kind, text: kind === "object" ? content.replace(/[\s\p{Cc}]/gu, " ").trim() : content };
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

type Created = BridgeCommands["create_objects"]["result"];
type Failed = Created["failed"];

// The end of a cord that names a box which was not created; `null`: neither does. A box of the level may have that name as its id: the cord is not meant for it.
const missingEnd = ({ from, to }: Connection, missing: FailedObject[]): string | null =>
	[from, to].find((end) => missing.some(({ name }) => name === end)) ?? null;

// What create_objects built, everything that failed (including what was refused
// before it reached Max), and port hints for the refused patchcords.
interface CreationReport extends Omit<Created, "context"> {
	ports: PortHints | null;
}

export function creationReport(
	{ context, ...result }: Created,
	refused: Failed,
	reference: (name: string) => RefSummary | null,
): CreationReport {
	const objects = [...refused.objects, ...result.failed.objects];
	// Failed cords name their ends as the command did: a local name or an existing id.
	const created = new Map(result.objects.map((o) => [o.name, o.id]));
	const idOf = (ref: string) => created.get(ref) ?? ref;
	const cords = result.failed.connections
		.filter((c) => missingEnd(c, objects) === null)
		.map((c) => ({ ...c, from: idOf(c.from), to: idOf(c.to) }));
	return {
		objects: result.objects,
		connected: result.connected,
		failed: { objects, connections: [...refused.connections, ...result.failed.connections] },
		ports: portHints(cords, context, reference),
	};
}

const someFailed = (failed: Failed, data: Record<string, unknown>): CallToolResult =>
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
				"Create boxes and patchcords in ONE call. `connections` call a box by its `name` here, or by its id when it exists already. The id of a new box is its name with `_` in place of everything but letters (a–z, A–Z), digits and `_`, and with a number added when that is taken: take the ids from the answer. Omit x/y for auto-layout by signal flow below existing objects. The answer names the `patch` and the `level` in it that it all went to. Items that fail are listed in `failed` (the rest is built), with the documented `ports` of objects whose patchcord Max refused.",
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
			const missing = checked.flatMap(({ box, error }) => (error === null ? [] : [{ name: box.name, error }]));
			const allowed = checked.flatMap(({ box, error }) => (error === null ? [box] : []));
			const ends = connections.map((cord) => ({ cord, end: missingEnd(cord, missing) }));
			const refused = {
				objects: missing,
				connections: ends.flatMap(({ cord, end }) =>
					end === null ? [] : [{ ...cord, error: `the box "${end}" was refused: see failed.objects` }],
				),
			};
			const cords = ends.flatMap(({ cord, end }) => (end === null ? [cord] : []));
			// The bridge would open a patch for nothing.
			if (allowed.length + cords.length === 0) return someFailed(refused, {});
			const reply = await bridge.call("create_objects", { objects: allowed, connections: cords });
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
