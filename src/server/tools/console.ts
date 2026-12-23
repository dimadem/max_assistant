/**
 * The console tool: what Max printed, as get_console shows it.
 */

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { BridgeCommands, ConsoleEntry } from "../../shared/bridge-contract.ts";
import type { Bridge } from "../bridge-client.ts";
import { fail, json, READ } from "./tool.ts";

interface ConsoleReport {
	entries: ConsoleEntry[];
	/** Lines left out: older than the first of `entries` */
	skipped: number;
	/** Pass as `after` to read only what is printed from now on */
	next: number;
}

/** The last `limit` lines. */
export function consoleReport(
	result: BridgeCommands["get_console"]["result"],
	errorsOnly: boolean,
	limit: number,
): ConsoleReport {
	const entries = errorsOnly ? result.entries.filter((e) => e.kind === "error") : result.entries;
	const skipped = Math.max(0, entries.length - limit);
	return { entries: entries.slice(skipped), skipped, next: result.next };
}

export function registerConsoleTools(server: McpServer, bridge: Bridge): void {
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
			const reply = await bridge.call("get_console", { after });
			return reply.ok ? json(consoleReport(reply, errors_only, limit)) : fail(reply.error, null);
		},
	);
}
