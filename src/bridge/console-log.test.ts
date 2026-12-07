import { expect, test } from "bun:test";
import { createConsoleLog } from "./console-log.ts";

test("lines are numbered from 1 and read after a cursor", () => {
	const log = createConsoleLog(10);
	log.line(3, "print", "hello");
	log.line(3, "print", "again");
	expect(log.read(0)).toEqual({
		entries: [
			{ seq: 1, kind: "message", source: "print", text: "hello" },
			{ seq: 2, kind: "message", source: "print", text: "again" },
		],
		next: 2,
	});
	expect(log.read(1).entries.map((e) => e.seq)).toEqual([2]);
	expect(log.read(2)).toEqual({ entries: [], next: 2 });
});

test("a line is an error when its type was reported as one, before or after the line", () => {
	const log = createConsoleLog(10);
	log.line(1, "newobj", "nope: No such object");
	log.line(3, "print", "fine");
	log.errorType(1);
	log.line(1, "cycle~", "bad");
	expect(log.read(0).entries.map((e) => e.kind)).toEqual(["error", "message", "error"]);
});

test("a line without text arrives with its type in place of the text", () => {
	const log = createConsoleLog(10);
	log.line(3, "print", 3);
	expect(log.read(0).entries[0]?.text).toBe("");
});

test("an object named by a number is logged under that name", () => {
	const log = createConsoleLog(10);
	log.line(3, 440, "text");
	expect(log.read(0).entries[0]?.source).toBe("440");
});

test("only the last lines are kept, and their numbers stay", () => {
	const log = createConsoleLog(2);
	for (const text of ["a", "b", "c"]) log.line(3, "print", text);
	expect(log.read(0)).toEqual({
		entries: [
			{ seq: 2, kind: "message", source: "print", text: "b" },
			{ seq: 3, kind: "message", source: "print", text: "c" },
		],
		next: 3,
	});
});

test("a cursor from before a reload, ahead of the log, starts over", () => {
	const log = createConsoleLog(10);
	log.line(3, "print", "after reload");
	expect(log.read(40).entries.map((e) => e.seq)).toEqual([1]);
});
