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
	expect(consoleReport({ entries, next: 6, capturing: true }, false)).toEqual({ entries, next: 6 });
});

test("errors_only keeps errors but still advances the cursor past everything read", () => {
	expect(consoleReport({ entries, next: 6, capturing: true }, true)).toEqual({ entries: [error], next: 6 });
});

test("an empty console is a valid answer", () => {
	expect(consoleReport({ entries: [], next: 6, capturing: true }, true)).toEqual({ entries: [], next: 6 });
});

test("no [console] connected → null, even if the bridge sent entries", () => {
	expect(consoleReport({ entries, next: 6, capturing: false }, false)).toBeNull();
});
