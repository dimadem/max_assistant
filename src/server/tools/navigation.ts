/**
 * Tools that choose where edits go: which open patch, and which subpatcher
 * level inside it.
 */

import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { BridgeCommands } from "../../shared/bridge-contract.ts";
import type { Bridge } from "../bridge-client.ts";
import { describePatch } from "../patch-view.ts";
import { patchOnDisk } from "../project-files.ts";
import { fail, json, READ, WRITE } from "./tool.ts";

// open_subpatcher / close_subpatcher → the level arrived at, as get_patch_context shows it.
async function navigate<K extends "open_subpatcher" | "close_subpatcher">(
	bridge: Bridge,
	type: K,
	params: BridgeCommands[K]["params"],
): Promise<CallToolResult> {
	const reply = await bridge.call(type, params);
	return reply.ok ? json(describePatch(reply.context)) : fail(reply.error, null);
}

// list_patches / select_patch → the open patches, the target marked.
async function patches<K extends "list_patches" | "select_patch">(
	bridge: Bridge,
	type: K,
	params: BridgeCommands[K]["params"],
): Promise<CallToolResult> {
	const reply = await bridge.call(type, params);
	return reply.ok ? json({ patches: reply.patches.map(patchOnDisk) }) : fail(reply.error, null);
}

export function registerNavigationTools(server: McpServer, bridge: Bridge): void {
	server.registerTool(
		"list_patches",
		{
			title: "Open patches",
			description:
				"Patcher windows open in Max that can be edited: `title`, `path` (its file, null when never saved), and `target: true` for the one edits go to (on none: the chosen patch is closed, and edits are refused). A patch opened while Max is in the background can be missing: it shows up once Max has been in front.",
			inputSchema: z.strictObject({}),
			annotations: READ,
		},
		async () => patches(bridge, "list_patches", {}),
	);

	server.registerTool(
		"select_patch",
		{
			title: "Choose patch",
			description:
				"Lock edits to the open patch with this `title` (from list_patches) instead of the window the user focused last; null goes back to following focus. Either way you are at the top level of the patch afterwards. Edits never move to another patch unnoticed: when the chosen one is closed, they are refused; when the user went to another one while you follow the focus, the next edit is refused once. Returns the open patches. When two have the same title, choose one with open_patch and its path.",
			inputSchema: z.strictObject({ title: z.string().nullable().describe("Exact title from list_patches, or null") }),
			annotations: WRITE,
		},
		async ({ title }) => patches(bridge, "select_patch", { title, path: null }),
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
		async (p) => navigate(bridge, "open_subpatcher", p),
	);

	server.registerTool(
		"close_subpatcher",
		{
			title: "Leave subpatcher",
			description: "Go up one level. Returns that level, as get_patch_context does.",
			inputSchema: z.strictObject({}),
			annotations: WRITE,
		},
		async () => navigate(bridge, "close_subpatcher", {}),
	);
}
