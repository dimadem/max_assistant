/**
 * The Max console as the get_console tool shows it.
 */

import type { BridgeCommands, ConsoleEntry } from "../shared/bridge-contract.ts";

interface ConsoleReport {
	entries: ConsoleEntry[];
	/** Pass as `after` to read only what is printed from now on */
	next: number;
}

/** `null` when the bridge has no [console] to read from. */
export function consoleReport(
	result: BridgeCommands["get_console"]["result"],
	errorsOnly: boolean,
): ConsoleReport | null {
	if (!result.capturing) return null;
	const entries = errorsOnly ? result.entries.filter((e) => e.kind === "error") : result.entries;
	return { entries, next: result.next };
}
