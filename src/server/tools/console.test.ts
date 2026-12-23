import { expect, test } from "bun:test";
import type { ConsoleEntry } from "../../shared/bridge-contract.ts";
import { consoleReport } from "./console.ts";

const error: ConsoleEntry = { seq: 5, kind: "error", source: "newobj", text: "nosuchthing: No such object" };
const entries: ConsoleEntry[] = [
	{ seq: 4, kind: "message", source: "print", text: "hello" },
	error,
	{ seq: 6, kind: "message", source: "print", text: "done" },
];

test("passes every entry and the cursor through", () => {
	expect(consoleReport({ entries, next: 6, capturing: true }, false, 50)).toEqual({ entries, skipped: 0, next: 6 });
});

test("errors_only keeps errors but still advances the cursor past everything read", () => {
	expect(consoleReport({ entries, next: 6, capturing: true }, true, 50)).toEqual({
		entries: [error],
		skipped: 0,
		next: 6,
	});
});

test("limit keeps the newest lines, counts the others, and leaves the cursor at the end", () => {
	expect(consoleReport({ entries, next: 6, capturing: true }, false, 2)).toEqual({
		entries: entries.slice(1),
		skipped: 1,
		next: 6,
	});
	// of the lines asked for: the two messages are not counted
	expect(consoleReport({ entries, next: 6, capturing: true }, true, 1)).toMatchObject({ entries: [error], skipped: 0 });
});

test("an empty console is a valid answer", () => {
	expect(consoleReport({ entries: [], next: 6, capturing: true }, true, 50)).toEqual({
		entries: [],
		skipped: 0,
		next: 6,
	});
});

test("no [console] connected → null, even if the bridge sent entries", () => {
	expect(consoleReport({ entries, next: 6, capturing: false }, false, 50)).toBeNull();
});
