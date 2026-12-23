/**
 * Tools that read the patch: the whole level, or the cords of one object.
 */

import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { PatchContext } from "../../shared/patch.ts";
import { BRIDGE_INFO, callBridge } from "../bridge-client.ts";
import { describePatch, FULL } from "../patch-view.ts";
import { fail, json, READ } from "./tool.ts";

// Read the live patch, or fail the tool call with the bridge error.
async function withContext(
	fn: (ctx: PatchContext, note: string | null) => CallToolResult | Promise<CallToolResult>,
): Promise<CallToolResult> {
	const reply = await callBridge(BRIDGE_INFO, "get_context", {});
	return reply.ok ? fn(reply.context, reply.note) : fail(reply.error, null);
}

export function registerReadingTools(server: McpServer): void {
	server.registerTool(
		"get_patch_context",
		{
			title: "Read patch",
			description:
				"The live patch being edited: `patch` (window title), `path` (the subpatchers entered, empty at the top level), objects (id, maxclass, text, rect [x,y,w,h], `subpatcher: true` when open_subpatcher can enter it), connections {from, outlet, to, inlet} and warnings. Inlet/outlet counts aren't available live — see get_object_docs. Call first.",
			inputSchema: z.strictObject({}),
			annotations: READ,
		},
		async () => withContext((ctx, note) => json({ ...describePatch(ctx, FULL), ...(note ? { note } : {}) })),
	);

	server.registerTool(
		"get_object_connections",
		{
			title: "Object connections",
			description: "Inputs and outputs of one object by id.",
			inputSchema: z.strictObject({ id: z.string().describe("Object id from get_patch_context") }),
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
}
