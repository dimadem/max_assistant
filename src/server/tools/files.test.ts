/**
 * The project tools against a fake Max: a few windows, script boxes and real
 * files in a temp directory. What the real Max does some time after a command,
 * this one does after two more answers.
 */

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ScriptBox, ScriptRef } from "../../shared/bridge-contract.ts";
import type { Bridge } from "../bridge-client.ts";
import { fakeBridge } from "../fake-bridge.ts";
import { posixPath, VOLUMES } from "../project-files.ts";
import { answered, failure } from "../test-client.ts";
import { openPatch, projectReport, reloadPatch, restartScript, savePatch } from "./files.ts";

const SOON = { forMs: 5000, everyMs: 2 };
const BRIEF = { forMs: 60, everyMs: 5 };
// The first of two waits has time to succeed, the second never does.
const ENOUGH_FOR_ONE = { forMs: 400, everyMs: 5 };
const HOUR = 3_600_000; // a test that waits this long fails
const PROCESS = { change: SOON, hold: { forMs: 500, everyMs: 20 } };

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
	/** Files Max was asked to open and has not shown */
	opening: string[];
	/** Commands Max takes without doing anything */
	ignores: string[];
	/** A started script ends again at once */
	crashes: boolean;
	/** What the bridge refuses get_script_state with */
	lost: string | null;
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
	opening: [],
	ignores: [],
	crashes: false,
	lost: null,
	hangsAfter: null,
	userGoesTo: null,
});
let max = start();
let seen: string[] = [];
let late: { answers: number; effect: () => void }[] = [];
let hanging = false;
let compiled: string[] = [];

const identity = (path: string) => ({ title: path.replace(/^.*\/|\.maxpat$/g, ""), path });
const patches = () => max.windows.map((path) => ({ ...identity(path), target: path === max.target }));

function does(what: string, effect: () => void): void {
	if (!max.ignores.includes(what)) late.push({ answers: 2, effect });
	if (max.hangsAfter === what) hanging = true;
}

// The boxes of these scripts, node.script or the others.
const boxesOf = (scripts: ScriptRef[], node: boolean) =>
	max.scripts.filter((box) => (box.running !== null) === node && scripts.some(({ file }) => file === box.file));

function setRunning(boxes: ScriptBox[], running: boolean): void {
	const names = boxes.map((box) => box.file);
	max.scripts = max.scripts.map((box) => (names.includes(box.file) ? { ...box, running } : box));
}

const fake = fakeBridge({
	list_patches: () => ({ ok: true, patches: patches() }),
	select_patch({ path }) {
		max.target = path;
		return { ok: true, patches: patches() };
	},
	get_files() {
		const patch = { ...identity(max.target ?? ""), path: max.target, unsaved: max.unsaved };
		if (max.userGoesTo) max.target = max.userGoesTo;
		return { ok: true, patch, patchers: [], scripts: max.scripts };
	},
	open_patch({ path }) {
		const file = posixPath(path, VOLUMES);
		const asked = !max.opening.includes(file);
		if (asked) does("open", () => max.windows.push(file));
		return { ok: true, asked };
	},
	save_patch() {
		if (max.refusal) return { ok: false, error: max.refusal };
		const path = max.target ?? "";
		if (max.unsaved) setTimeout(() => max.ignores.includes("save") || utimesSync(path, new Date(), new Date()), 10);
		return { ok: true, patch: identity(path), asked: max.unsaved };
	},
	close_patch() {
		if (max.refusal) return { ok: false, error: max.refusal };
		const path = max.target ?? ""; // no target from here on
		max.target = null;
		does("close", () => {
			max.windows = max.windows.filter((window) => window !== path);
		});
		return { ok: true, patch: identity(path) };
	},
	get_script_state({ scripts }) {
		if (max.lost) return { ok: false, error: max.lost };
		const boxes = boxesOf(scripts, true);
		return { ok: true, boxes: boxes.length, running: boxes.filter((box) => box.running).length };
	},
	control_script({ scripts, action }) {
		const boxes = boxesOf(scripts, true);
		does(action, () => {
			setRunning(boxes, action === "start");
			if (action === "start" && max.crashes) late.push({ answers: 1, effect: () => setRunning(boxes, false) });
		});
		return { ok: true, boxes: boxes.length };
	},
	compile_script({ scripts, path }) {
		compiled.push(path);
		return { ok: true, boxes: boxesOf(scripts, false).length };
	},
});

const bridge: Bridge = {
	async call(type, params) {
		if (hanging) return new Promise(() => {});
		for (const event of late) if (--event.answers < 0) event.effect();
		late = late.filter((event) => event.answers >= 0);
		seen.push("action" in params ? `${type} ${params.action}` : type);
		return fake.call(type, params);
	},
};

beforeEach(() => {
	max = start();
	seen = [];
	late = [];
	hanging = false;
	compiled = [];
});
afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

// The commands sent, without the repeats of looking again.
const steps = () => seen.filter((type, i) => type !== seen[i - 1]);

describe("open_patch", () => {
	test("opens the file, waits for its window and chooses it", async () => {
		max.windows = [other];
		expect(answered(await openPatch(bridge, main, SOON))).toEqual({
			patch: { title: "main", path: main },
			already_open: false,
		});
		expect(steps()).toEqual(["list_patches", "open_patch", "list_patches", "select_patch"]);
		expect(max.target).toBe(main);
	});

	test("only chooses a patch that is open", async () => {
		expect(answered(await openPatch(bridge, other, SOON))).toEqual({
			patch: { title: "other", path: other },
			already_open: true,
		});
		expect(steps()).toEqual(["list_patches", "select_patch"]);
	});

	test("refuses what is not a .maxpat on disk without asking Max", async () => {
		expect(failure(await openPatch(bridge, "main.maxpat", SOON))).toContain("Not the absolute path of a .maxpat");
		expect(failure(await openPatch(bridge, file("dmx.js"), SOON))).toContain("Not the absolute path of a .maxpat");
		expect(failure(await openPatch(bridge, file("gone.maxpat"), SOON))).toContain("There is no file");
		expect(seen).toEqual([]);
	});

	test("says so when no window shows up in time, and chooses nothing", async () => {
		Object.assign(max, { windows: [other], target: other, ignores: ["open"] });
		const error = failure(await openPatch(bridge, main, BRIEF));
		expect(error).toContain(`Max was asked to open ${main}, but its window is not seen yet`);
		expect(error).toContain("Do not repeat open_patch");
		expect(max.target).toBe(other);
	});

	test("says the same at once when Max was asked before", async () => {
		Object.assign(max, { windows: [other], opening: [main] });
		// A single look would come after an hour.
		const error = failure(await openPatch(bridge, main, { forMs: HOUR, everyMs: HOUR }));
		expect(error).toContain(`Max was asked to open ${main}, but its window is not seen yet`);
		expect(steps()).toEqual(["list_patches", "open_patch"]);
	});

	test("keeps to its time when Max stops answering", async () => {
		Object.assign(max, { windows: [other], hangsAfter: "open" });
		expect(failure(await openPatch(bridge, main, BRIEF))).toContain("its window is not seen");
	});
});

describe("save_patch", () => {
	test("succeeds once the file has changed, and answers some time after that", async () => {
		max.unsaved = true;
		const before = statSync(main).mtimeMs;
		expect(answered(await savePatch(bridge, SOON, 300))).toEqual({
			patch: { title: "main", path: main },
			saved: true,
		});
		const written = statSync(main).mtimeMs;
		expect(written).not.toBe(before);
		expect(Date.now() - written).toBeGreaterThan(250); // timers are not exact
	});

	test("without unsaved edits leaves the file alone, and does not wait", async () => {
		const before = statSync(main).mtimeMs;
		// A single look would come after an hour.
		expect(answered(await savePatch(bridge, { forMs: HOUR, everyMs: HOUR }, HOUR))).toEqual({
			patch: { title: "main", path: main },
			saved: false,
		});
		expect(statSync(main).mtimeMs).toBe(before);
	});

	test("fails when the file does not change", async () => {
		Object.assign(max, { unsaved: true, ignores: ["save"] });
		expect(failure(await savePatch(bridge, BRIEF, HOUR))).toContain("the file did not change");
	});

	test("passes on the refusal for a patch without a file", async () => {
		Object.assign(max, { target: null, refusal: "never saved" });
		expect(failure(await savePatch(bridge, SOON, HOUR))).toBe("never saved");
	});

	test("says which patch was saved when the user went to another one", async () => {
		Object.assign(max, { unsaved: true, userGoesTo: other });
		expect(failure(await savePatch(bridge, SOON, HOUR))).toContain(`save_patch went to that one: ${other}`);
	});
});

describe("reload_patch", () => {
	test("closes the patch, waits until it is gone, and opens and chooses it again", async () => {
		expect(answered(await reloadPatch(bridge, SOON))).toEqual({ patch: { title: "main", path: main } });
		expect(steps()).toEqual(["get_files", "close_patch", "list_patches", "open_patch", "list_patches", "select_patch"]);
		expect(max.windows).toEqual([other, main]);
	});

	test("passes on the refusal for unsaved edits, and opens nothing", async () => {
		max.refusal = "Edits in Max that are not saved would be lost: main.maxpat";
		expect(failure(await reloadPatch(bridge, SOON))).toBe("Edits in Max that are not saved would be lost: main.maxpat");
		expect(steps()).toEqual(["get_files", "close_patch"]);
	});

	test("does not close a patch whose file is gone", async () => {
		max.target = file("gone.maxpat");
		expect(failure(await reloadPatch(bridge, SOON))).toContain("not on disk any more");
		expect(steps()).toEqual(["get_files"]);
	});

	test("does not open a second one when the patch stays open", async () => {
		max.ignores = ["close"];
		expect(failure(await reloadPatch(bridge, BRIEF))).toContain(`asked to close ${main}, but it was still open`);
		expect(seen).not.toContain("open_patch");
	});

	test("names the file when the patch closed and did not open again", async () => {
		max.ignores = ["open"];
		expect(failure(await reloadPatch(bridge, ENOUGH_FOR_ONE))).toContain(
			`The patch ${main} was closed. Max was asked to open ${main}, but its window is not seen yet`,
		);
		expect(max.windows).toEqual([other]);
	});
});

describe("restart_script", () => {
	test("node.script: stops, waits, starts, waits, and looks once more", async () => {
		expect(answered(await restartScript(bridge, file("news.mjs"), PROCESS))).toEqual({
			path: file("news.mjs"),
			boxes: 1,
			running: true,
		});
		expect(steps()).toEqual([
			"get_files",
			"control_script stop",
			"get_script_state",
			"control_script start",
			"get_script_state",
		]);
	});

	test("stops a script that does not seem to run, too: a second process may", async () => {
		max.scripts = [{ ...script("node.script", "news.mjs"), running: false }];
		expect(answered(await restartScript(bridge, file("news.mjs"), PROCESS))).toMatchObject({ running: true });
		expect(steps()).toContain("control_script stop");
	});

	test("v8: compiles the file by its full path, and has no process to report on", async () => {
		expect(answered(await restartScript(bridge, file("dmx.js"), PROCESS))).toEqual({
			path: file("dmx.js"),
			boxes: 1,
			running: null,
		});
		expect(seen).toEqual(["get_files", "compile_script"]);
		expect(compiled).toEqual([file("dmx.js")]);
	});

	test("refuses a file no box runs, and one that is not there", async () => {
		expect(failure(await restartScript(bridge, file("unused.js"), PROCESS))).toContain('No script box in "main" runs');
		expect(failure(await restartScript(bridge, file("gone.js"), PROCESS))).toContain(
			"Not the absolute path of an existing",
		);
		expect(seen).toEqual(["get_files"]);
	});

	test("does not start a script that did not stop", async () => {
		max.ignores = ["stop"];
		expect(failure(await restartScript(bridge, file("news.mjs"), { ...PROCESS, change: BRIEF }))).toContain(
			"was not started again. Max did not report it stopped",
		);
		expect(seen).not.toContain("control_script start");
	});

	test("fails when the script does not come up, or ends right after, and says where to look", async () => {
		max.ignores = ["start"];
		const late = failure(await restartScript(bridge, file("news.mjs"), { ...PROCESS, change: ENOUGH_FOR_ONE }));
		expect(late).toContain("Max did not report it running");
		expect(late).toContain("node --check");
		Object.assign(max, start(), { crashes: true });
		expect(failure(await restartScript(bridge, file("news.mjs"), { ...PROCESS, hold: BRIEF }))).toContain(
			"It ended right after the start",
		);
	});

	test("says at once that the patch is not seen any more", async () => {
		max.lost = 'Edits go to the patch "main"';
		expect(failure(await restartScript(bridge, file("news.mjs"), PROCESS))).toContain(
			'was told to stop, and was not started again. Edits go to the patch "main"',
		);
	});
});

test("projectReport: paths on disk, scripts not found as null, nothing that ships with Max", () => {
	const app = "/Applications/Max.app/Contents/Resources/C74";
	const report = projectReport({
		patch: { title: "main", path: main, unsaved: true },
		patchers: [
			{ path: other, unsaved: false },
			{ path: `${app}/patchers/demosound.maxpat`, unsaved: false },
		],
		scripts: [script("node.script", "news.mjs"), script("js", "gone.js")],
	});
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
