/**
 * The project tools against a fake Max: a few windows, script boxes and real
 * files in a temp directory. What the real Max does some time after a command,
 * this one does after two more answers.
 */

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { ScriptBox, ScriptRef } from "../../shared/bridge-contract.ts";
import { serveFakeBridge } from "../fake-bridge.ts";
import { posixPath, VOLUMES } from "../project-files.ts";
import { openPatch, projectReport, reloadPatch, restartScript, savePatch } from "./files.ts";

const SOON = { forMs: 5000, everyMs: 2 };
const BRIEF = { forMs: 60, everyMs: 5 };
// The first of two waits has time to succeed, the second never does.
const ENOUGH_FOR_ONE = { forMs: 400, everyMs: 5 };

const dir = mkdtempSync(join(realpathSync(tmpdir()), "files-"));
const file = (name: string) => join(dir, name);
for (const name of ["main.maxpat", "other.maxpat", "news.mjs", "dmx.js", "unused.js"]) writeFileSync(file(name), "{}");
const [main, other] = [file("main.maxpat"), file("other.maxpat")];

const script = (object: string, name: string): ScriptBox => ({
	object,
	file: name,
	patcher: main,
	found: null,
	running: object === "node.script" ? true : null,
});

interface FakeMax {
	/** Paths of the open windows; the target is `target` */
	windows: string[];
	target: string | null;
	/** The target has unsaved edits */
	unsaved: boolean;
	scripts: ScriptBox[];
	/** What the bridge refuses close_patch or save_patch with */
	refusal: string | null;
	/** Commands Max takes without doing anything */
	ignores: string[];
	/** Commands after which the bridge answers nothing any more */
	hangsAfter: string | null;
	/** The patch the user goes to right after get_files */
	userGoesTo: string | null;
}
const start = (): FakeMax => ({
	windows: [main, other],
	target: main,
	unsaved: false,
	scripts: [script("node.script", "news.mjs"), script("v8", "dmx.js")],
	refusal: null,
	ignores: [],
	hangsAfter: null,
	userGoesTo: null,
});
let max = start();
let seen: string[] = [];
let late: { answers: number; effect: () => void }[] = [];
let hanging = false;

interface Command {
	type: string;
	title: string | null;
	path: string | null;
	scripts: ScriptRef[];
	action: string;
}

const title = (path: string) => path.replace(/^.*\/|\.maxpat$/g, "");
const patches = () => max.windows.map((path) => ({ title: title(path), path, target: path === max.target }));

function does(what: string, effect: () => void): object {
	if (!max.ignores.includes(what)) late.push({ answers: 2, effect });
	if (max.hangsAfter === what) hanging = true;
	return { ok: true };
}

function answer(cmd: Command): object {
	switch (cmd.type) {
		case "list_patches":
			return { ok: true, patches: patches() };
		case "select_patch":
			max.target = cmd.path;
			return { ok: true, patches: patches() };
		case "get_files": {
			const patch = { title: title(max.target ?? ""), path: max.target, unsaved: max.unsaved };
			if (max.userGoesTo) max.target = max.userGoesTo;
			return { ok: true, patch, patchers: [], scripts: max.scripts };
		}
		case "open_patch": {
			const path = posixPath(cmd.path ?? "", VOLUMES);
			return does("open", () => max.windows.push(path));
		}
		case "save_patch": {
			if (max.refusal) return { ok: false, error: max.refusal };
			const path = max.target ?? "";
			if (max.unsaved) setTimeout(() => max.ignores.includes("save") || utimesSync(path, new Date(), new Date()), 10);
			return { ok: true, path, asked: max.unsaved };
		}
		case "close_patch": {
			if (max.refusal) return { ok: false, error: max.refusal };
			const path = max.target; // no target from here on
			max.target = null;
			return {
				...does("close", () => {
					max.windows = max.windows.filter((window) => window !== path);
				}),
				path,
			};
		}
		case "get_running": {
			const node = max.scripts.filter((box) => box.running !== null && cmd.scripts.some((s) => s.file === box.file));
			return { ok: true, boxes: node.length, running: node.filter((box) => box.running).length };
		}
		case "control_script": {
			const isNode = cmd.action !== "compile";
			const told = max.scripts.filter(
				(box) => (box.running !== null) === isNode && cmd.scripts.some((s) => s.file === box.file),
			);
			const running = cmd.action === "start";
			return {
				...does(cmd.action, () => {
					if (isNode) max.scripts = max.scripts.map((box) => (told.includes(box) ? { ...box, running } : box));
				}),
				boxes: told.length,
			};
		}
		default:
			return { ok: false, error: `unknown command: ${cmd.type}` };
	}
}

const bridge = serveFakeBridge((body) => {
	const cmd: Command = JSON.parse(body);
	if (hanging) return new Promise<object>(() => {});
	for (const event of late) if (--event.answers < 0) event.effect();
	late = late.filter((event) => event.answers >= 0);
	seen.push(cmd.action ? `${cmd.type} ${cmd.action}` : cmd.type);
	return answer(cmd);
});
const info = file(".bridge.json");
writeFileSync(info, JSON.stringify(bridge.info));

beforeEach(() => {
	max = start();
	seen = [];
	late = [];
	hanging = false;
});
afterAll(() => {
	bridge.stop();
	rmSync(dir, { recursive: true, force: true });
});

// The commands sent, without the repeats of looking again.
const steps = () => seen.filter((type, i) => type !== seen[i - 1]);
const textOf = ({ content }: CallToolResult) => content.map((c) => (c.type === "text" ? c.text : "")).join("");
const failure = (result: CallToolResult) => (result.isError ? textOf(result) : null);
const answered = (result: CallToolResult): unknown => (result.isError ? textOf(result) : JSON.parse(textOf(result)));

describe("open_patch", () => {
	test("opens the file, waits for its window and chooses it", async () => {
		max.windows = [other];
		expect(answered(await openPatch(info, main, SOON))).toEqual({
			patch: { title: "main", path: main },
			already_open: false,
		});
		expect(steps()).toEqual(["list_patches", "open_patch", "list_patches", "select_patch"]);
		expect(max.target).toBe(main);
	});

	test("only chooses a patch that is open", async () => {
		expect(answered(await openPatch(info, other, SOON))).toEqual({
			patch: { title: "other", path: other },
			already_open: true,
		});
		expect(steps()).toEqual(["list_patches", "select_patch"]);
	});

	test("refuses what is not a .maxpat on disk without asking Max", async () => {
		expect(failure(await openPatch(info, "main.maxpat", SOON))).toContain("Not the absolute path of a .maxpat");
		expect(failure(await openPatch(info, file("dmx.js"), SOON))).toContain("Not the absolute path of a .maxpat");
		expect(failure(await openPatch(info, file("gone.maxpat"), SOON))).toContain("There is no file");
		expect(seen).toEqual([]);
	});

	test("says so when no window shows up in time, and chooses nothing", async () => {
		Object.assign(max, { windows: [other], target: other, ignores: ["open"] });
		expect(failure(await openPatch(info, main, BRIEF))).toContain(`Max was asked to open ${main}, but no window`);
		expect(max.target).toBe(other);
	});

	test("keeps to its time when Max stops answering", async () => {
		Object.assign(max, { windows: [other], hangsAfter: "open" });
		expect(failure(await openPatch(info, main, BRIEF))).toContain("no window of it showed up");
	});
});

describe("save_patch", () => {
	test("succeeds once the file has changed", async () => {
		max.unsaved = true;
		const before = statSync(main).mtimeMs;
		expect(answered(await savePatch(info, SOON))).toEqual({ path: main, saved: true });
		expect(statSync(main).mtimeMs).not.toBe(before);
	});

	test("without unsaved edits leaves the file alone, and does not wait for it", async () => {
		const before = statSync(main).mtimeMs;
		// A single look would come after an hour.
		expect(answered(await savePatch(info, { forMs: 3_600_000, everyMs: 3_600_000 }))).toEqual({
			path: main,
			saved: false,
		});
		expect(statSync(main).mtimeMs).toBe(before);
	});

	test("fails when the file does not change", async () => {
		Object.assign(max, { unsaved: true, ignores: ["save"] });
		expect(failure(await savePatch(info, BRIEF))).toContain("the file did not change");
	});

	test("passes on the refusal for a patch without a file", async () => {
		Object.assign(max, { target: null, refusal: "never saved" });
		expect(failure(await savePatch(info, SOON))).toBe("never saved");
	});

	test("says which patch was saved when the user went to another one", async () => {
		Object.assign(max, { unsaved: true, userGoesTo: other });
		expect(failure(await savePatch(info, SOON))).toContain(`save_patch went to that one: ${other}`);
	});
});

describe("reload_patch", () => {
	test("closes the patch, waits until it is gone, and opens and chooses it again", async () => {
		expect(answered(await reloadPatch(info, SOON))).toEqual({ patch: { title: "main", path: main } });
		expect(steps()).toEqual(["get_files", "close_patch", "list_patches", "open_patch", "list_patches", "select_patch"]);
		expect(max.windows).toEqual([other, main]);
	});

	test("passes on the refusal for unsaved edits, and opens nothing", async () => {
		max.refusal = "Edits in Max that are not saved would be lost: main.maxpat";
		expect(failure(await reloadPatch(info, SOON))).toBe("Edits in Max that are not saved would be lost: main.maxpat");
		expect(steps()).toEqual(["get_files", "close_patch"]);
	});

	test("does not close a patch whose file is gone", async () => {
		max.target = file("gone.maxpat");
		expect(failure(await reloadPatch(info, SOON))).toContain("not on disk any more");
		expect(steps()).toEqual(["get_files"]);
	});

	test("does not open a second one when the patch stays open", async () => {
		max.ignores = ["close"];
		expect(failure(await reloadPatch(info, BRIEF))).toContain(`asked to close ${main}, but it was still open`);
		expect(seen).not.toContain("open_patch");
	});

	test("names the file when the patch closed and did not open again", async () => {
		max.ignores = ["open"];
		expect(failure(await reloadPatch(info, ENOUGH_FOR_ONE))).toContain(
			`The patch was closed and is not open again: ${main}. Open it with open_patch.`,
		);
		expect(max.windows).toEqual([other]);
	});
});

describe("restart_script", () => {
	test("node.script: stops, waits, starts, waits", async () => {
		expect(answered(await restartScript(info, file("news.mjs"), SOON))).toEqual({
			path: file("news.mjs"),
			boxes: 1,
			running: true,
		});
		expect(steps()).toEqual(["get_files", "control_script stop", "get_running", "control_script start", "get_running"]);
	});

	test("v8: recompiles, and has no process to report on", async () => {
		expect(answered(await restartScript(info, file("dmx.js"), SOON))).toEqual({
			path: file("dmx.js"),
			boxes: 1,
			running: null,
		});
		expect(seen).toEqual(["get_files", "control_script compile"]);
	});

	test("refuses a file no box runs, and one that is not there", async () => {
		expect(failure(await restartScript(info, file("unused.js"), SOON))).toContain('No script box in "main" runs');
		expect(failure(await restartScript(info, file("gone.js"), SOON))).toContain("Not the absolute path of an existing");
		expect(seen).toEqual(["get_files"]);
	});

	test("does not start a script that did not stop", async () => {
		max.ignores = ["stop"];
		expect(failure(await restartScript(info, file("news.mjs"), BRIEF))).toContain("was not started again");
		expect(seen).not.toContain("control_script start");
	});

	test("fails when the script does not come up", async () => {
		max.ignores = ["start"];
		const report = JSON.parse(failure(await restartScript(info, file("news.mjs"), ENOUGH_FOR_ONE)) ?? "{}");
		expect(report).toEqual({
			error: expect.stringContaining("Read get_console"),
			path: file("news.mjs"),
			boxes: 1,
			running: false,
		});
	});
});

test("projectReport: paths on disk, scripts not found as null, nothing that ships with Max", () => {
	const app = "/Applications/Max.app/Contents/Resources/C74";
	const report = projectReport(
		{
			patch: { title: "main", path: main, unsaved: true },
			patchers: [
				{ path: other, unsaved: false },
				{ path: `${app}/patchers/demosound.maxpat`, unsaved: false },
			],
			scripts: [script("node.script", "news.mjs"), script("js", "gone.js")],
		},
		VOLUMES,
	);
	expect(report).toEqual({
		patch: { title: "main", path: main, unsaved: true },
		project: null,
		abstractions: [{ path: other, unsaved: false }],
		scripts: [
			{ object: "node.script", file: "news.mjs", path: file("news.mjs"), patcher: main, running: true },
			{ object: "js", file: "gone.js", path: null, patcher: main, running: null },
		],
	});
});
