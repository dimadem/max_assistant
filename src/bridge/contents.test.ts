import { describe, expect, test } from "bun:test";
import { atomsOf, contentsOf, firstArgument } from "./contents.ts";

interface Level {
	filepath: string;
	wind: { dirty: boolean | 0 | 1 };
	boxes: Box[];
}
interface Box {
	maxclass: string;
	boxtext: string;
	getattr(name: string): unknown;
	subpatcher(): Level | null;
}

const level = (filepath: string, dirty: 0 | 1, boxes: Box[]): Level => ({ filepath, wind: { dirty }, boxes });
const box = (boxtext: string): Box => ({
	maxclass: boxtext.split(" ")[0] ?? "",
	boxtext,
	getattr: () => null,
	subpatcher: () => null,
});
const holding = (inside: Level): Box => ({ ...box("jpatcher"), subpatcher: () => inside });
const contents = (top: Level) => {
	const { unsaved, patchers, scripts } = contentsOf(top, ({ boxes }) => boxes);
	return { unsaved, patchers, scripts: scripts.map(({ file, patcher, repeated }) => ({ file, patcher, repeated })) };
};

describe("firstArgument", () => {
	test("is the word after the class", () => {
		expect(firstArgument("node.script news.mjs @autostart 1 @watch 0")).toBe("news.mjs");
		expect(firstArgument("  js   lib/a.js 1 2")).toBe("lib/a.js");
	});
	test("keeps the spaces of a quoted or escaped name", () => {
		expect(firstArgument('js "my script.js" 1')).toBe("my script.js");
		expect(firstArgument("js my\\ script.js 1")).toBe("my script.js");
	});
	test("is null without one", () => {
		expect(firstArgument("v8")).toBeNull();
		expect(firstArgument("")).toBeNull();
		expect(firstArgument("v8 @autowatch 1")).toBeNull();
		expect(firstArgument('js ""')).toBeNull();
	});
});

test("atomsOf: a list, one value, or nothing", () => {
	expect(atomsOf(["--port", 80])).toEqual(["--port", 80]);
	expect(atomsOf("a")).toEqual(["a"]);
	expect(atomsOf(0)).toEqual([0]);
	expect(atomsOf("")).toEqual([]);
	expect(atomsOf([])).toEqual([]);
	expect(atomsOf(null)).toEqual([]);
	expect(atomsOf(undefined)).toEqual([]);
});

describe("contentsOf", () => {
	test("a [p name] belongs to the file around it, a patcher with a file is one of its own", () => {
		const news = level("HD:/news.maxpat", 0, [box("node.script news.mjs")]);
		const main = level("HD:/main.maxpat", 0, [
			box("cycle~ 440"),
			holding(level("", 0, [box("v8 dmx.js"), holding(news)])),
		]);
		expect(contents(main)).toEqual({
			unsaved: false,
			patchers: [{ path: "HD:/news.maxpat", unsaved: false }],
			scripts: [
				{ file: "dmx.js", patcher: "HD:/main.maxpat", repeated: false },
				{ file: "news.mjs", patcher: "HD:/news.maxpat", repeated: false },
			],
		});
	});

	test("a file loaded twice is listed once, unsaved when either instance is; its second instance's scripts are marked", () => {
		const voice = (dirty: 0 | 1) =>
			level("HD:/voice.maxpat", 0, [
				holding(level("", dirty, [])),
				holding(level("HD:/env.maxpat", 0, [box("js env.js")])),
			]);
		expect(contents(level("HD:/main.maxpat", 0, [holding(voice(0)), holding(voice(1))]))).toEqual({
			unsaved: false,
			patchers: [
				{ path: "HD:/voice.maxpat", unsaved: true },
				{ path: "HD:/env.maxpat", unsaved: false },
			],
			scripts: [
				{ file: "env.js", patcher: "HD:/env.maxpat", repeated: false },
				{ file: "env.js", patcher: "HD:/env.maxpat", repeated: true },
			],
		});
	});

	test("edits inside a [p name] are unsaved edits of the patch", () => {
		const main = level("HD:/main.maxpat", 0, [holding(level("", 1, []))]);
		expect(contents(main).unsaved).toBe(true);
	});

	test("unsaved unless the window clearly says otherwise", () => {
		const saying = (dirty: boolean | 0 | 1) => contents({ ...level("HD:/a.maxpat", 0, []), wind: { dirty } }).unsaved;
		expect([saying(0), saying(false), saying(1), saying(true)]).toEqual([false, false, true, true]);
		const silent = level("HD:/a.maxpat", 0, []);
		Object.defineProperty(silent, "wind", {
			get: () => {
				throw new Error("no window");
			},
		});
		expect(contents(silent).unsaved).toBe(true);
	});

	test("the file of a jsui is its attribute; code boxes and boxes without a file are left out", () => {
		const jsui = (filename: unknown): Box => ({
			...box("jsui"),
			getattr: (name) => (name === "filename" ? filename : null),
		});
		const main = level("", 0, [
			jsui("dial.js"),
			jsui(""),
			jsui(0),
			box("v8.codebox x.js"),
			box("jstrigger y.js"),
			box("js"),
		]);
		expect(contents(main).scripts).toEqual([{ file: "dial.js", patcher: null, repeated: false }]);
	});
});
