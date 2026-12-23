/**
 * Tools that read the patch: the whole level, or the cords of one object.
 */

import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { BridgeCommands } from "../../shared/bridge-contract.ts";
import type { Bridge } from "../bridge-client.ts";
import { describeContent, describePatch, placeOf } from "../patch-view.ts";
import { fail, json, READ } from "./tool.ts";

// Read the live patch, or fail the tool call with the bridge error.
async function withContext(
	bridge: Bridge,
	fn: (live: BridgeCommands["get_context"]["result"]) => CallToolResult,
): Promise<CallToolResult> {
	const reply = await bridge.call("get_context", {});
	return reply.ok ? fn(reply) : fail(reply.error, null);
}

export function registerReadingTools(server: McpServer, bridge: Bridge): void {
	server.registerTool(
		"get_patch_context",
		{
			title: "Read patch",
			description:
				"The live patch being edited: `patch` (window `title`, and `path`, its file on disk, null when never saved), `level` (names of the subpatchers entered, empty at the top level), objects (id, maxclass, text, rect [x,y,w,h], `subpatcher: true` when open_subpatcher can enter it), connections {from, outlet, to, inlet} and warnings. Inlet/outlet counts aren't available live — see get_object_docs. Call first.",
			inputSchema: z.strictObject({}),
			annotations: READ,
		},
		async () =>
			withContext(bridge, ({ context, note }) => json({ ...describePatch(context), ...(note ? { note } : {}) })),
	);

	server.registerTool(
		"get_object_connections",
		{
			title: "Object connections",
			description: "Inputs and outputs of one object by id, with the `patch` and the `level` it is on.",
			inputSchema: z.strictObject({ id: z.string().describe("Object id from get_patch_context") }),
			annotations: READ,
		},
		async ({ id }) =>
			withContext(bridge, ({ context }) => {
				const { objects, connections } = describeContent(context, { rect: true });
				const object = objects.find((o) => o.id === id);
				const place = placeOf(context); // the target may be another patch than before
				if (!object) return fail(`Object "${id}" not found. Ids: ${objects.map((o) => o.id).join(", ")}`, place);
				return json({
					...place,
					object,
					inputs: connections.filter((c) => c.to === id),
					outputs: connections.filter((c) => c.from === id),
				});
			}),
	);
}
