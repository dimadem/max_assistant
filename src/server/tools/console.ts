/**
 * The console tool: what Max printed, as get_console shows it.
 */

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { BridgeCommands, ConsoleEntry } from "../../shared/bridge-contract.ts";
import { BRIDGE_INFO, bareBridge, callBridge } from "../bridge-client.ts";
import { fail, json, READ } from "./tool.ts";

const NO_CONSOLE = bareBridge("read the Max console");

interface ConsoleReport {
	entries: ConsoleEntry[];
	/** Lines left out: older than the first of `entries` */
	skipped: number;
	/** Pass as `after` to read only what is printed from now on */
	next: number;
}

/** The last `limit` lines; `null` when the bridge has no [console] to read from. */
export function consoleReport(
	result: BridgeCommands["get_console"]["result"],
	errorsOnly: boolean,
	limit: number,
): ConsoleReport | null {
	if (!result.capturing) return null;
	const entries = errorsOnly ? result.entries.filter((e) => e.kind === "error") : result.entries;
	const skipped = Math.max(0, entries.length - limit);
	return { entries: entries.slice(skipped), skipped, next: result.next };
}

export function registerConsoleTools(server: McpServer): void {
	server.registerTool(
		"get_console",
		{
			title: "Read Max console",
			description:
				"Lines Max printed to its console (the Max window): `kind` (error | message — warnings and plain posts are both `message`), `source` (the object that printed it) and `text`. The last `limit` lines; `skipped` says how many older ones were left out. Returns `next`: pass it as `after` to get only newer lines. Not captured: anything a [v8] object prints, its JavaScript errors included.",
			inputSchema: z.strictObject({
				after: z.number().int().nonnegative().default(0).describe("`next` from the previous call; 0 = everything kept"),
				errors_only: z.boolean().default(false),
				limit: z.number().int().min(1).max(500).default(50).describe("How many lines at most, the newest ones"),
			}),
			annotations: READ,
		},
		async ({ after, errors_only, limit }) => {
			const reply = await callBridge(BRIDGE_INFO, "get_console", { after });
			if (!reply.ok) return fail(reply.error, null);
			const report = consoleReport(reply, errors_only, limit);
			return report ? json(report) : fail(NO_CONSOLE, null);
		},
	);
}
