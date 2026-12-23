/**
 * The log of Max console lines get_console reads from. No Max API here: the
 * lines arrive as `console_line` / `console_error_type` messages (console.ts).
 */

import type { ConsoleEntry } from "../shared/bridge-contract.ts";

/** An argument of a Max message */
export type Atom = string | number;

interface Line {
	seq: number;
	/** Message type number of [console] */
	type: Atom;
	source: string;
	text: string;
}

/** Keeps the last `limit` lines. */
export function createConsoleLog(limit: number) {
	const lines: Line[] = []; // oldest first
	const errorTypes = new Set<Atom>();
	let seq = 0;

	return {
		/** One console line. `text` is the type again when the line had none. */
		line(type: Atom, source: Atom, text: Atom): void {
			lines.push({ seq: ++seq, type, source: String(source), text: typeof text === "string" ? text : "" });
			if (lines.length > limit) lines.shift();
		},

		/** A type [console @showonlyerrors 1] let through: lines of this type are errors, those already logged too. */
		errorType(type: Atom): void {
			errorTypes.add(type);
		},

		/** The lines after the cursor `after`, and the cursor after the last line. */
		read(after: number): { entries: ConsoleEntry[]; next: number } {
			// A cursor ahead of the log was issued before a script reload: start over.
			const from = after > seq ? 0 : after;
			const entries = lines
				.filter((line) => line.seq > from)
				.map(
					(line): ConsoleEntry => ({
						seq: line.seq,
						kind: errorTypes.has(line.type) ? "error" : "message",
						source: line.source,
						text: line.text,
					}),
				);
			return { entries, next: seq };
		},
	};
}
