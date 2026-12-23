/**
 * Tools that choose where edits go: which open patch, and which subpatcher
 * level inside it.
 */

import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { BridgeCommands } from "../../shared/bridge-contract.ts";
import { BRIDGE_INFO, callBridge } from "../bridge-client.ts";
import { describePatch, FULL } from "../patch-view.ts";
import { posixPath, VOLUMES } from "../project-files.ts";
import { fail, json, READ, WRITE } from "./tool.ts";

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
	if (!reply.ok) return fail(reply.error, null);
	const onDisk = (path: string | null) => (path === null ? null : posixPath(path, VOLUMES));
	return json({ patches: reply.patches.map((patch) => ({ ...patch, path: onDisk(patch.path) })) });
}

export function registerNavigationTools(server: McpServer): void {
	server.registerTool(
		"list_patches",
		{
			title: "Open patches",
			description:
				"Patcher windows open in Max that can be edited: `title`, `path` (its file, null when never saved), and `target: true` for the one edits go to (on none: the chosen patch is closed, and edits are refused). A patch opened while Max is in the background can be missing: it shows up once Max has been in front.",
			inputSchema: z.strictObject({}),
			annotations: READ,
		},
		async () => patches("list_patches", {}),
	);

	server.registerTool(
		"select_patch",
		{
			title: "Choose patch",
			description:
				"Lock edits to the open patch with this `title` (from list_patches) instead of the window the user focused last; null goes back to following focus. Edits never move to another patch by themselves: when the chosen one is closed, they are refused. Returns the open patches. When two have the same title, choose one with open_patch and its path.",
			inputSchema: z.strictObject({ title: z.string().nullable().describe("Exact title from list_patches, or null") }),
			annotations: WRITE,
		},
		async ({ title }) => patches("select_patch", { title, path: null }),
	);

	server.registerTool(
		"open_subpatcher",
		{
			title: "Enter subpatcher",
			description:
				"Go into a subpatcher box (`subpatcher: true`) of the current level. Every tool then reads and edits that level until close_subpatcher. Returns the level, as get_patch_context does.",
			inputSchema: z.strictObject({ id: z.string().describe("Id of the subpatcher box") }),
			annotations: WRITE,
		},
		async (p) => navigate("open_subpatcher", p),
	);

	server.registerTool(
		"close_subpatcher",
		{
			title: "Leave subpatcher",
			description: "Go up one level. Returns that level, as get_patch_context does.",
			inputSchema: z.strictObject({}),
			annotations: WRITE,
		},
		async () => navigate("close_subpatcher", {}),
	);
}
