/**
 * The project tools: where the files of the patch are, and the steps on them
 * only the running Max can do — open, save and reload a patch, restart a
 * script. The files themselves the agent edits with its own tools.
 *
 * Max does what it is asked after the bridge has answered, so each tool then
 * looks until the result is there, for a limited time.
 */

import { extname, isAbsolute } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { BridgeCommands, BridgeFailure, OpenPatch, ScriptRef } from "../../shared/bridge-contract.ts";
import type { PatchIdentity } from "../../shared/patch.ts";
import type { Bridge } from "../bridge-client.ts";
import {
	isFile,
	isInMaxApp,
	locateScripts,
	maxPath,
	modifiedAt,
	patchOnDisk,
	posixPath,
	sameFile,
	VOLUMES,
} from "../project-files.ts";
import { DESTROY, fail, json, READ, RESTART, WRITE } from "./tool.ts";

/** How long to look for a result in Max, and how often. */
interface Wait {
	forMs: number;
	everyMs: number;
}
const WINDOW_CHANGE: Wait = { forMs: 5_000, everyMs: 250 };
const FILE_WRITE: Wait = { forMs: 3_000, everyMs: 100 };
/** Max misses a change made to a file right after it saved it (seen at 0 s, not at 1 s), and its next save would undo it. */
const AFTER_SAVE_MS = 1_500;
/** A node.script process: a change shows within 50 ms, and a script that fails at once is gone 20 ms after that. */
interface ProcessWait {
	change: Wait;
	/** One more look, to see that it still runs */
	hold: Wait;
}
const PROCESS: ProcessWait = { change: { forMs: 5_000, everyMs: 100 }, hold: { forMs: 1_500, everyMs: 700 } };

const TARGET_CHANGED =
	"The user went to another patch meanwhile, and nothing was restarted. Lock the patch you mean with select_patch, then try again.";

const onDisk = (path: string) => posixPath(path, VOLUMES);

/**
 * Asks again and again until the answer is the one waited for, and gives it;
 * `null` when the time is up. The limit holds for an answer that does not come,
 * too: nothing says that the bridge answers while Max shows a dialog.
 */
async function waitFor<Answer>(
	wait: Wait,
	ask: () => Promise<Answer>,
	isIt: (answer: Answer) => boolean,
): Promise<Answer | null> {
	let timeUp = false;
	const deadline = sleep(wait.forMs, null, { ref: false }).then((none) => {
		timeUp = true;
		return none;
	});
	const look = async (): Promise<Answer | null> => {
		while (true) {
			await sleep(wait.everyMs);
			if (timeUp) return null;
			const answer = await ask();
			if (isIt(answer)) return answer;
		}
	};
	return Promise.race([look(), deadline]);
}

/** What get_project_files answers: POSIX paths, without the files that come with Max. */
export function projectReport(files: BridgeCommands["get_files"]["result"]) {
	const { project, scripts } = locateScripts(files, VOLUMES);
	return {
		patch: patchOnDisk(files.patch),
		project,
		abstractions: files.patchers
			.map(({ path, unsaved }) => ({ path: onDisk(path), unsaved }))
			.filter(({ path }) => !isInMaxApp(path)),
		scripts: scripts
			.filter(({ path }) => path === null || !isInMaxApp(path))
			.map(({ object, file, path, patcher, running }) => ({
				object,
				file,
				path,
				patcher: patcher === null ? null : onDisk(patcher),
				running,
			})),
	};
}

async function getProjectFiles(bridge: Bridge): Promise<CallToolResult> {
	const files = await bridge.call("get_files", {});
	return files.ok ? json(projectReport(files)) : fail(files.error, null);
}

type Chosen = { ok: true; patch: PatchIdentity } | BridgeFailure;

async function choose(bridge: Bridge, { title, path }: PatchIdentity): Promise<Chosen> {
	const reply = await bridge.call("select_patch", { title: null, path });
	return reply.ok ? { ok: true, patch: patchOnDisk({ title, path }) } : reply;
}

const findOpen = (patches: OpenPatch[], file: string): OpenPatch | null =>
	patches.find(({ path }) => path !== null && sameFile(onDisk(path), file)) ?? null;

// Opens a file that is not open yet, `path` as the bridge has it, and locks edits to it.
async function openAndChoose(bridge: Bridge, path: string, wait: Wait): Promise<Chosen> {
	const file = onDisk(path);
	const opening = await bridge.call("open_patch", { path });
	if (!opening.ok) return opening;
	// When Max was asked before, the wait is over already.
	const listed = opening.asked
		? await waitFor(
				wait,
				() => bridge.call("list_patches", {}),
				(reply) => reply.ok && findOpen(reply.patches, file) !== null,
			)
		: null;
	const open = listed?.ok ? findOpen(listed.patches, file) : null;
	if (open !== null) return choose(bridge, open);
	return {
		ok: false,
		error: `Max was asked to open ${file}, but its window is not seen yet. Most likely the patch is open, and Max shows it when the user is back at Max: ask the user to go there, then check list_patches. Do not repeat open_patch. Edits are locked to this patch, and refused until it is seen. If Max could not open the file, get_console says why.`,
	};
}

export async function openPatch(bridge: Bridge, file: string, wait: Wait): Promise<CallToolResult> {
	const path = onDisk(file); // the bridge names a patch as Max does
	if (!isAbsolute(path) || extname(path) !== ".maxpat")
		return fail(`Not the absolute path of a .maxpat file: ${path}`, null);
	if (!isFile(path)) return fail(`There is no file ${path}`, null);
	const listed = await bridge.call("list_patches", {});
	if (!listed.ok) return fail(listed.error, null);
	const open = findOpen(listed.patches, path);
	const chosen = open === null ? await openAndChoose(bridge, maxPath(path, VOLUMES), wait) : await choose(bridge, open);
	if (!chosen.ok) return fail(chosen.error, null);
	return json({ patch: chosen.patch, already_open: open !== null });
}

export async function savePatch(bridge: Bridge, wait: Wait, afterSaveMs: number): Promise<CallToolResult> {
	const files = await bridge.call("get_files", {});
	if (!files.ok) return fail(files.error, null);
	const before = files.patch.path === null ? null : modifiedAt(onDisk(files.patch.path));
	const saved = await bridge.call("save_patch", {});
	if (!saved.ok) return fail(saved.error, null);
	const patch = patchOnDisk(saved.patch);
	const { path } = patch;
	if (saved.patch.path !== files.patch.path)
		return fail(
			`The user went to another patch meanwhile, and save_patch went to that one: ${path}. Lock the patch you mean with select_patch and save again.`,
			null,
		);
	if (!saved.asked) return json({ patch, saved: false });
	const written = await waitFor(
		wait,
		async () => modifiedAt(path),
		(at) => at !== null && at !== before,
	);
	if (written !== null) {
		await sleep(afterSaveMs);
		return json({ patch, saved: true });
	}
	return fail(
		`Max was asked to save ${path}, but the file did not change in ${wait.forMs / 1000} s: take the edits as unsaved. Max may be showing a dialog, or the file may be write-protected: see get_console and ask the user to look at Max.`,
		null,
	);
}

export async function reloadPatch(bridge: Bridge, wait: Wait): Promise<CallToolResult> {
	const files = await bridge.call("get_files", {});
	if (!files.ok) return fail(files.error, null);
	const before = files.patch.path;
	if (before !== null && !isFile(onDisk(before)))
		return fail(`${onDisk(before)} is not on disk any more: the patch would close and could not open again.`, null);
	const closed = await bridge.call("close_patch", {});
	if (!closed.ok) return fail(closed.error, null);
	const { path } = patchOnDisk(closed.patch);
	const gone = await waitFor(
		wait,
		() => bridge.call("list_patches", {}),
		(reply) => reply.ok && !reply.patches.some((patch) => patch.path === closed.patch.path),
	);
	if (gone === null)
		return fail(
			`Max was asked to close ${path}, but it was still open after ${wait.forMs / 1000} s, so it was not opened again. Max may be showing a dialog: ask the user to look. Then check list_patches; open_patch opens the file, or chooses it when it is open.`,
			null,
		);
	const chosen = await openAndChoose(bridge, closed.patch.path, wait);
	if (!chosen.ok) return fail(`The patch ${path} was closed. ${chosen.error}`, null);
	return json({ patch: chosen.patch });
}

const SEE_STDERR =
	"What node printed about it is not in the Max console: run `node --check` on the file with your own tools, or ask the user to connect the right outlet of the box to a [print], then restart it again and read get_console.";

// The node.script boxes of `scripts`, which all run `path`. The bridge sends `stop` whatever `running` says.
async function restartProcesses(
	bridge: Bridge,
	path: string,
	scripts: ScriptRef[],
	wait: ProcessWait,
): Promise<{ ok: true; boxes: number } | BridgeFailure> {
	const stopped = await bridge.call("control_script", { scripts, action: "stop" });
	if (!stopped.ok) return stopped;
	const { boxes } = stopped;
	if (boxes === 0) return { ok: false, error: TARGET_CHANGED };
	// `null` once that many processes run; otherwise why not.
	const problem = async (limit: Wait, running: number, late: string): Promise<string | null> => {
		const state = await waitFor(
			limit,
			() => bridge.call("get_script_state", { scripts }),
			(state) => !state.ok || (state.boxes === boxes && state.running === running),
		);
		if (state === null) return late;
		return state.ok ? null : state.error;
	};
	const seconds = `${wait.change.forMs / 1000} s`;
	const alive = await problem(wait.change, 0, `Max did not report it stopped in ${seconds}.`);
	if (alive) return { ok: false, error: `${path} was told to stop, and was not started again. ${alive}` };
	const started = await bridge.call("control_script", { scripts, action: "start" });
	if (!started.ok) return { ok: false, error: `${path} was stopped, and was not started again. ${started.error}` };
	const dead =
		(await problem(wait.change, boxes, `Max did not report it running in ${seconds}. ${SEE_STDERR}`)) ??
		(await problem(wait.hold, boxes, `It ended right after the start. ${SEE_STDERR}`));
	return dead
		? { ok: false, error: `${path} was stopped and started, but does not run. ${dead}` }
		: { ok: true, boxes };
}

export async function restartScript(bridge: Bridge, path: string, wait: ProcessWait): Promise<CallToolResult> {
	if (!isAbsolute(path) || !isFile(path)) return fail(`Not the absolute path of an existing file: ${path}`, null);
	const files = await bridge.call("get_files", {});
	if (!files.ok) return fail(files.error, null);
	const used = locateScripts(files, VOLUMES).scripts.filter(
		(script) => script.path !== null && sameFile(script.path, path),
	);
	if (used.length === 0)
		return fail(
			`No script box in "${files.patch.title}" runs ${path}. get_project_files lists those that run a file; a module a script imports is loaded with that script: restart it instead.`,
			null,
		);
	const scripts = used.map(({ file, patcher }) => ({ file, patcher }));
	let boxes = 0;
	let running: boolean | null = null;
	if (used.some(({ object }) => object !== "node.script")) {
		const compiled = await bridge.call("compile_script", { scripts, path });
		if (!compiled.ok) return fail(compiled.error, null);
		if (compiled.boxes === 0) return fail(TARGET_CHANGED, null);
		boxes += compiled.boxes;
	}
	if (used.some(({ object }) => object === "node.script")) {
		const restarted = await restartProcesses(bridge, path, scripts, wait);
		if (!restarted.ok) return fail(restarted.error, null);
		boxes += restarted.boxes;
		running = true;
	}
	return json({ path, boxes, running });
}

export function registerFileTools(server: McpServer, bridge: Bridge): void {
	server.registerTool(
		"get_project_files",
		{
			title: "Project files",
			description:
				"Where the patch being edited is on disk, to edit its code with your own file tools: `patch`, `project` (the .maxproj it belongs to), `abstractions` (patcher files loaded inside it, at any depth) and `scripts` (js, v8, jsui, v8ui, node.script: `file` as the box names it, `path` on disk, null when not found; `patcher` is the file the box is in; `running` for node.script: what Max reports, which can be wrong for a box that started two processes). `unsaved: true`: Max has changes that are not in the file — edits, or only its mark on a patcher whose node.script or v8 file changed on disk. Check it before you write a .maxpat: about a second later Max reads the file by itself, in place of its unsaved changes. Files that ship with Max are left out.",
			inputSchema: z.strictObject({}),
			annotations: READ,
		},
		async () => getProjectFiles(bridge),
	);

	server.registerTool(
		"open_patch",
		{
			title: "Open patch",
			description:
				"Open a .maxpat file in Max and lock edits to it, as select_patch does; a patch that is open already is only chosen. Opening starts the patch — loadbang, node.script with autostart, sound if audio is on: tell the user first. Until its window is seen, edits are refused rather than go to another patch. When it is not seen in time, the patch is most likely open all the same and shows up when the user is back at Max: do not repeat open_patch.",
			inputSchema: z.strictObject({ path: z.string().describe("Absolute path of the .maxpat file") }),
			annotations: WRITE,
		},
		async ({ path }) => openPatch(bridge, path, WINDOW_CHANGE),
	);

	server.registerTool(
		"save_patch",
		{
			title: "Save patch",
			description:
				"Save the patch being edited to its file, overwriting it with what Max has. Without unsaved edits in Max the file is not touched (`saved: false`). Do not call it right after you wrote the file: wait 2 s, until Max has read it. Saves the patch itself, not the abstractions inside it. A patch that was never saved the user has to save once.",
			inputSchema: z.strictObject({}),
			annotations: DESTROY,
		},
		async () => savePatch(bridge, FILE_WRITE, AFTER_SAVE_MS),
	);

	server.registerTool(
		"reload_patch",
		{
			title: "Reload patch",
			description:
				"Close the patch being edited and open it again from its file, to start all of it anew, loadbang included. Not needed to take a .maxpat you wrote: Max reads it by itself in about a second. Interrupts sound and node.script processes: tell the user first. Refused when `unsaved` is true for the patch or a file inside it (see get_project_files): the user decides what to do with that. You are at the top level afterwards, and ids are new: read the patch again.",
			inputSchema: z.strictObject({}),
			annotations: RESTART,
		},
		async () => reloadPatch(bridge, WINDOW_CHANGE),
	);

	server.registerTool(
		"restart_script",
		{
			title: "Restart script",
			description:
				"Make every box of the patch that runs this script file take it from disk again. node.script: the process is stopped and started with the arguments in the box's `args` attribute (not those of a `script start …` message in the patch), and its state is lost. js, v8, jsui, v8ui: read from disk and compiled. Returns `boxes`, how many, and `running` (null without node.script): true when the process still runs a moment after the start. Errors of js and jsui are in get_console; those of v8 and what node prints are not.",
			inputSchema: z.strictObject({ path: z.string().describe("Absolute path, from get_project_files → scripts") }),
			annotations: RESTART,
		},
		async ({ path }) => restartScript(bridge, path, PROCESS),
	);
}
