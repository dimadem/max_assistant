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
import type { BridgeCommands, BridgeFailure } from "../../shared/bridge-contract.ts";
import { BRIDGE_INFO, callBridge } from "../bridge-client.ts";
import {
	isFile,
	isInMaxApp,
	locateScripts,
	maxPath,
	modifiedAt,
	posixPath,
	sameFile,
	VOLUMES,
} from "../project-files.ts";
import { DESTROY, fail, json, READ, WRITE } from "./tool.ts";

/** How long to look for a result in Max, and how often. */
interface Wait {
	forMs: number;
	everyMs: number;
}
const WINDOW_CHANGE: Wait = { forMs: 10_000, everyMs: 250 };
const FILE_WRITE: Wait = { forMs: 3_000, everyMs: 100 };
const PROCESS_CHANGE: Wait = { forMs: 10_000, everyMs: 250 };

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
export function projectReport(files: BridgeCommands["get_files"]["result"], volumes: string) {
	const posix = (path: string | null) => (path === null ? null : posixPath(path, volumes));
	const { project, scripts } = locateScripts(files, volumes);
	return {
		patch: { ...files.patch, path: posix(files.patch.path) },
		project,
		abstractions: files.patchers
			.map(({ path, unsaved }) => ({ path: posixPath(path, volumes), unsaved }))
			.filter(({ path }) => !isInMaxApp(path)),
		scripts: scripts
			.filter(({ path }) => path === null || !isInMaxApp(path))
			.map(({ object, file, path, patcher, running }) => ({ object, file, path, patcher: posix(patcher), running })),
	};
}

async function getProjectFiles(infoPath: string): Promise<CallToolResult> {
	const files = await callBridge(infoPath, "get_files", {});
	return files.ok ? json(projectReport(files, VOLUMES)) : fail(files.error, null);
}

type Chosen = { ok: true; title: string; path: string } | BridgeFailure;

// `path` as the bridge has it.
async function choose(infoPath: string, path: string): Promise<Chosen> {
	const reply = await callBridge(infoPath, "select_patch", { title: null, path });
	if (!reply.ok) return reply;
	const chosen = reply.patches.find((patch) => patch.path === path);
	return { ok: true, title: chosen?.title ?? "", path: onDisk(path) };
}

// Opens a file that is not open yet, and locks edits to it.
async function openAndChoose(infoPath: string, path: string, wait: Wait): Promise<Chosen> {
	const file = onDisk(path);
	const asked = await callBridge(infoPath, "open_patch", { path });
	if (!asked.ok) return asked;
	const listed = await waitFor(
		wait,
		() => callBridge(infoPath, "list_patches", {}),
		(reply) => reply.ok && findOpen(reply.patches, file) !== null,
	);
	const open = listed?.ok ? findOpen(listed.patches, file) : null;
	if (open !== null) return choose(infoPath, open);
	return {
		ok: false,
		error: `Max was asked to open ${file}, but no window of it showed up in ${wait.forMs / 1000} s. It may still be loading (list_patches), or have failed (get_console), or Max may be showing a dialog: ask the user to look at Max and click the patch if it is there.`,
	};
}

function findOpen(patches: BridgeCommands["list_patches"]["result"]["patches"], file: string): string | null {
	return (
		patches.flatMap(({ path }) => (path === null ? [] : [path])).find((path) => sameFile(onDisk(path), file)) ?? null
	);
}

export async function openPatch(infoPath: string, path: string, wait: Wait): Promise<CallToolResult> {
	if (!isAbsolute(path) || extname(path) !== ".maxpat")
		return fail(`Not the absolute path of a .maxpat file: ${path}`, null);
	if (!isFile(path)) return fail(`There is no file ${path}`, null);
	const listed = await callBridge(infoPath, "list_patches", {});
	if (!listed.ok) return fail(listed.error, null);
	const open = findOpen(listed.patches, path);
	const chosen =
		open === null ? await openAndChoose(infoPath, maxPath(path, VOLUMES), wait) : await choose(infoPath, open);
	if (!chosen.ok) return fail(chosen.error, null);
	return json({ patch: { title: chosen.title, path: chosen.path }, already_open: open !== null });
}

export async function savePatch(infoPath: string, wait: Wait): Promise<CallToolResult> {
	const files = await callBridge(infoPath, "get_files", {});
	if (!files.ok) return fail(files.error, null);
	const before = files.patch.path === null ? null : modifiedAt(onDisk(files.patch.path));
	const saved = await callBridge(infoPath, "save_patch", {});
	if (!saved.ok) return fail(saved.error, null);
	const path = onDisk(saved.path);
	if (saved.path !== files.patch.path)
		return fail(
			`The user went to another patch meanwhile, and save_patch went to that one: ${path}. Lock the patch you mean with select_patch and save again.`,
			null,
		);
	if (!saved.asked) return json({ path, saved: false });
	const written = await waitFor(
		wait,
		async () => modifiedAt(path),
		(at) => at !== null && at !== before,
	);
	if (written !== null) return json({ path, saved: true });
	return fail(
		`Max was asked to save ${path}, but the file did not change in ${wait.forMs / 1000} s: take the edits as unsaved. Max may be showing a dialog, or the file may be write-protected: see get_console and ask the user to look at Max.`,
		null,
	);
}

export async function reloadPatch(infoPath: string, wait: Wait): Promise<CallToolResult> {
	const files = await callBridge(infoPath, "get_files", {});
	if (!files.ok) return fail(files.error, null);
	const before = files.patch.path;
	if (before !== null && !isFile(onDisk(before)))
		return fail(`${onDisk(before)} is not on disk any more: the patch would close and could not open again.`, null);
	const closed = await callBridge(infoPath, "close_patch", {});
	if (!closed.ok) return fail(closed.error, null);
	const path = onDisk(closed.path);
	const gone = await waitFor(
		wait,
		() => callBridge(infoPath, "list_patches", {}),
		(reply) => reply.ok && !reply.patches.some((patch) => patch.path === closed.path),
	);
	if (gone === null)
		return fail(
			`Max was asked to close ${path}, but it was still open after ${wait.forMs / 1000} s, so it was not opened again. Max may be showing a dialog: ask the user to look. Then check list_patches; open_patch opens the file, or chooses it when it is open.`,
			null,
		);
	const chosen = await openAndChoose(infoPath, closed.path, wait);
	if (!chosen.ok)
		return fail(`The patch was closed and is not open again: ${path}. Open it with open_patch. ${chosen.error}`, null);
	return json({ patch: { title: chosen.title, path: chosen.path } });
}

export async function restartScript(infoPath: string, path: string, wait: Wait): Promise<CallToolResult> {
	if (!isAbsolute(path) || !isFile(path)) return fail(`Not the absolute path of an existing file: ${path}`, null);
	const files = await callBridge(infoPath, "get_files", {});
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
		const compiled = await callBridge(infoPath, "control_script", { scripts, action: "compile" });
		if (!compiled.ok) return fail(compiled.error, null);
		if (compiled.boxes === 0) return fail(TARGET_CHANGED, null);
		boxes += compiled.boxes;
	}
	if (used.some(({ object }) => object === "node.script")) {
		const stopped = await callBridge(infoPath, "control_script", { scripts, action: "stop" });
		if (!stopped.ok) return fail(stopped.error, null);
		if (stopped.boxes === 0) return fail(TARGET_CHANGED, null);
		const processes = (wanted: (state: BridgeCommands["get_running"]["result"]) => boolean) =>
			waitFor(
				wait,
				() => callBridge(infoPath, "get_running", { scripts }),
				(state) => state.ok && state.boxes === stopped.boxes && wanted(state),
			);
		if ((await processes((state) => state.running === 0)) === null)
			return fail(
				`${path} was told to stop, but Max did not report it stopped in ${wait.forMs / 1000} s, so it was not started again. See get_project_files for \`running\`, and get_console.`,
				null,
			);
		const started = await callBridge(infoPath, "control_script", { scripts, action: "start" });
		if (!started.ok) return fail(`${path} was stopped and not started again: ${started.error}`, null);
		boxes += started.boxes;
		running = (await processes((state) => state.running === state.boxes)) !== null;
		if (!running)
			return fail(
				`${path} was stopped and told to start, but was not running after ${wait.forMs / 1000} s: it failed or ended by itself. Read get_console.`,
				{ path, boxes, running },
			);
	}
	return json({ path, boxes, running });
}

export function registerFileTools(server: McpServer): void {
	server.registerTool(
		"get_project_files",
		{
			title: "Project files",
			description:
				"Where the patch being edited is on disk, to edit its code with your own file tools: `patch`, `project` (the .maxproj it belongs to), `abstractions` (patcher files loaded inside it, at any depth) and `scripts` (js, v8, jsui, v8ui, node.script: `file` as the box names it, `path` on disk, null when not found; `patcher` is the file the box is in; `running` for node.script). `unsaved: true`: Max has edits that are not in the file. Files that ship with Max are left out.",
			inputSchema: z.object({}),
			annotations: READ,
		},
		async () => getProjectFiles(BRIDGE_INFO),
	);

	server.registerTool(
		"open_patch",
		{
			title: "Open patch",
			description:
				"Open a .maxpat file in Max and lock edits to it, as select_patch does; a patch that is open already is only chosen. Opening starts the patch — loadbang, node.script with autostart, sound if audio is on: tell the user first.",
			inputSchema: z.object({ path: z.string().describe("Absolute path of the .maxpat file") }),
			annotations: WRITE,
		},
		async ({ path }) => openPatch(BRIDGE_INFO, path, WINDOW_CHANGE),
	);

	server.registerTool(
		"save_patch",
		{
			title: "Save patch",
			description:
				"Save the patch being edited to its file, overwriting it with what Max has. Without unsaved edits in Max the file is not touched (`saved: false`). With them, do not call it when the file was changed on disk after Max opened it: those changes would be lost. Saves the patch itself, not the abstractions inside it. A patch that was never saved the user has to save once.",
			inputSchema: z.object({}),
			annotations: DESTROY,
		},
		async () => savePatch(BRIDGE_INFO, FILE_WRITE),
	);

	server.registerTool(
		"reload_patch",
		{
			title: "Reload patch",
			description:
				"Close the patch being edited and open it again from its file, so that Max takes changes you made on disk to it or its abstractions. This restarts everything in the patch, sound and node.script processes too: tell the user first. Refused when Max has unsaved edits of the patch or of a file inside it. You are at the top level afterwards, and ids are new: read the patch again.",
			inputSchema: z.object({}),
			annotations: DESTROY,
		},
		async () => reloadPatch(BRIDGE_INFO, WINDOW_CHANGE),
	);

	server.registerTool(
		"restart_script",
		{
			title: "Restart script",
			description:
				"Make every box of the patch that runs this script file take it from disk again. node.script: the process is stopped and started with the arguments in the box's `args` attribute (not those of a `script start …` message in the patch), and its state is lost. js, v8, jsui, v8ui: recompiled. Returns `boxes`, how many, and `running` (null without node.script). Errors in the script itself are in get_console, except those of v8.",
			inputSchema: z.object({ path: z.string().describe("Absolute path, from get_project_files → scripts") }),
			annotations: DESTROY,
		},
		async ({ path }) => restartScript(BRIDGE_INFO, path, PROCESS_CHANGE),
	);
}
