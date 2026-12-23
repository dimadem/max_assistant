/**
 * The MCP server end to end: a real server process (stdio JSON-RPC) against a
 * fake Max that answers bridge commands.
 */

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Box, PatchContext } from "../shared/patch.ts";
import { serveFakeBridge } from "./fake-bridge.ts";
import { MAX_REFPAGES } from "./max-docs.ts";

const REFUSED_CORD = "Max refused the cord";
const box = (id: string, text: string): Box => ({
	id,
	maxclass: "newobj",
	text,
	rect: [0, 0, 60, 22],
	inlets: null,
	outlets: null,
	selected: false,
	subpatcher: false,
});
const context: PatchContext = {
	patch: "demo",
	path: [],
	boxes: [box("osc", "cycle~ 440"), box("out", "dac~"), { ...box("voice", "p voice"), subpatcher: true }],
	connections: [],
};
const inside: PatchContext = { patch: "demo", path: ["voice"], boxes: [box("in", "inlet")], connections: [] };
const patches = [
	{ title: "demo", path: "No Such Disk:/shows/demo.maxpat", target: true },
	{ title: "other", path: null, target: false },
];
const patchesOnDisk = [{ ...patches[0], path: "/Volumes/No Such Disk/shows/demo.maxpat" }, patches[1]];
const files = {
	patch: { title: "demo", path: "No Such Disk:/shows/demo.maxpat", unsaved: true },
	patchers: [{ path: "No Such Disk:/shows/voice.maxpat", unsaved: false }],
	scripts: [{ object: "node.script", file: "a.mjs", patcher: null, found: null, running: false }],
};
const UNSAVED = "Edits in Max that are not saved would be lost: demo.maxpat";

// Fake Max: creates every object it is asked for and refuses every patchcord;
// it knows two patches, one of them with unsaved edits, and one subpatcher. Its audio output clips on channel 1
// and is silent on channel 2, in a reading a previous measure_audio started
// (never, when `cut`); audio switches two get_audio calls after set_audio.
// Tests set `audio`.
interface Command {
	type: string;
	objects: { name: string }[];
	connections: object[];
	title: string | null;
	path: string | null;
	id: string;
	seconds: number;
	on: boolean;
}
const seen: Command[] = [];
const seenAt: number[] = [];
const audio = { metering: true, dsp: true, reading: false, cut: false, switching: 0 };
function answer(cmd: Command): object {
	switch (cmd.type) {
		case "get_context":
			return { ok: true, context, note: null };
		case "list_patches":
			return { ok: true, patches };
		case "select_patch":
			return cmd.title === "gone" ? { ok: false, error: 'No open patch is titled "gone".' } : { ok: true, patches };
		case "get_files":
			return { ok: true, ...files };
		case "save_patch":
		case "close_patch":
			return { ok: false, error: UNSAVED };
		case "open_subpatcher":
			return cmd.id === "voice" ? { ok: true, context: inside } : { ok: false, error: `${cmd.id} is not a subpatcher` };
		case "close_subpatcher":
			return { ok: true, context };
		case "connect_objects":
			return { ok: false, error: REFUSED_CORD };
		case "measure_audio": {
			const read = audio.dsp && audio.reading && !audio.cut;
			audio.reading = audio.dsp;
			return {
				ok: true,
				metering: audio.metering,
				dsp: audio.dsp,
				seconds: read ? cmd.seconds : 0,
				channels: [
					{ peak: read ? 1 : 0, rms: read ? 0.5 : 0 },
					{ peak: 0, rms: 0 },
				],
			};
		}
		case "get_audio":
			if (audio.switching > 0 && --audio.switching === 0) audio.dsp = !audio.dsp;
			return { ok: true, metering: audio.metering, dsp: audio.dsp };
		case "set_audio":
			audio.switching = 2;
			return { ok: true };
		case "create_fragment":
			return {
				ok: true,
				objects: cmd.objects.map((o) => ({ name: o.name, id: o.name })),
				connected: 0,
				failed: { objects: [], connections: cmd.connections.map((c) => ({ ...c, error: REFUSED_CORD })) },
				context,
			};
		default:
			return { ok: true, id: "new", maxclass: "newobj", context };
	}
}
const bridge = serveFakeBridge((body) => {
	const cmd: Command = JSON.parse(body);
	seen.push(cmd);
	seenAt.push(Date.now());
	return answer(cmd);
});
const infoPath = join(mkdtempSync(join(tmpdir(), "mcp-")), ".bridge.json");
writeFileSync(infoPath, JSON.stringify(bridge.info));

const server = Bun.spawn(["bun", join(import.meta.dir, "mcp-server.ts")], {
	stdin: "pipe",
	stdout: "pipe",
	stderr: "inherit",
	env: { ...process.env, MAX_BRIDGE_INFO: infoPath },
});
const lines = server.stdout.pipeThrough(new TextDecoderStream()).getReader();
let buffered = "";
let nextId = 1;

function send(message: object): void {
	server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

// One request, then the result of the response with the same id (the text of a tool result).
async function request(method: string, params: object): Promise<{ isError: boolean; text: string }> {
	const id = nextId++;
	send({ id, method, params });
	for (;;) {
		const end = buffered.indexOf("\n");
		if (end < 0) {
			const { value, done } = await lines.read();
			if (done) throw new Error("the MCP server closed its output");
			buffered += value;
			continue;
		}
		const message = JSON.parse(buffered.slice(0, end));
		buffered = buffered.slice(end + 1);
		if (message.id !== id) continue;
		const { isError = false, content = [] } = message.result;
		return { isError, text: content[0]?.text ?? "" };
	}
}

const call = (name: string, args: object) => request("tools/call", { name, arguments: args });

await request("initialize", {
	protocolVersion: "2025-11-25",
	capabilities: {},
	clientInfo: { name: "test", version: "0" },
});
send({ method: "notifications/initialized" });

afterAll(() => {
	server.kill();
	bridge.stop();
});

test("create_object refuses an object that runs code without asking Max", async () => {
	seen.length = 0;
	const { isError, text } = await call("create_object", { text: "v8 evil.js", x: 0, y: 0 });
	expect(isError).toBe(true);
	expect(text).toContain("add this object to the patch by hand");
	expect(seen).toEqual([]);
});

test("create_patch_fragment refuses only the code box and builds the rest", async () => {
	seen.length = 0;
	const { isError, text } = await call("create_patch_fragment", {
		objects: [
			{ name: "code", text: "node.script evil.js" },
			{ name: "gain", text: "*~ 0.5" },
		],
	});
	expect(isError).toBe(true);
	expect(JSON.parse(text)).toMatchObject({
		error: "1 item(s) failed — see failed",
		objects: [{ name: "gain", id: "gain" }],
		failed: { objects: [{ name: "code", error: expect.stringContaining("by hand") }], connections: [] },
	});
	const sent = seen.find((c) => c.type === "create_fragment");
	expect(sent?.objects.map((o) => o.name)).toEqual(["gain"]);
});

test("create_patch_fragment with every box refused and no connections never reaches Max", async () => {
	seen.length = 0;
	const { isError, text } = await call("create_patch_fragment", {
		objects: [
			{ name: "a", text: "js evil.js" },
			{ name: "b", text: "mxj Evil" },
		],
	});
	expect(isError).toBe(true);
	expect(JSON.parse(text)).toMatchObject({
		error: "2 item(s) failed — see failed",
		objects: [],
		connected: 0,
		failed: { objects: [{ name: "a" }, { name: "b" }], connections: [] },
	});
	expect(seen).toEqual([]);
});

// The hints are read from Max's own reference pages.
const withMax = test.skipIf(!existsSync(MAX_REFPAGES));

withMax("connect_objects: a refused cord between existing objects comes with their documented ports", async () => {
	const { isError, text } = await call("connect_objects", { from: "osc", outlet: 2, to: "out", inlet: 0 });
	expect(isError).toBe(true);
	const error = JSON.parse(text);
	expect(error).toMatchObject({ error: REFUSED_CORD, ports: { note: expect.stringContaining("more or fewer") } });
	expect(error.ports.outlets["cycle~"]).toEqual([{ id: 0, type: "signal", digest: "Output" }]);
	expect(error.ports.inlets["dac~"].length).toBeGreaterThan(0);
});

test("connect_objects: no ports when an end does not exist", async () => {
	const { isError, text } = await call("connect_objects", { from: "osc", outlet: 0, to: "gone", inlet: 0 });
	expect({ isError, text }).toEqual({ isError: true, text: REFUSED_CORD });
});

withMax("create_patch_fragment: refused cords are structured and hinted", async () => {
	const { isError, text } = await call("create_patch_fragment", {
		objects: [{ name: "osc", text: "cycle~ 440" }],
		connections: [{ from: "osc", outlet: 1, to: "out", inlet: 0 }],
	});
	expect(isError).toBe(true);
	const error = JSON.parse(text);
	expect(error.failed.connections).toEqual([{ from: "osc", outlet: 1, to: "out", inlet: 0, error: REFUSED_CORD }]);
	expect(Object.keys(error.ports.outlets)).toEqual(["cycle~"]);
	expect(Object.keys(error.ports.inlets)).toEqual(["dac~"]);
});

test("get_patch_context shows the path, and marks only the boxes that are subpatchers", async () => {
	const patch = JSON.parse((await call("get_patch_context", {})).text);
	expect(patch).toMatchObject({ patch: "demo", path: [] });
	expect(patch.objects.map((o: object) => "subpatcher" in o)).toEqual([false, false, true]);
	expect(patch.objects[2]).toMatchObject({ id: "voice", subpatcher: true });
});

test("list_patches returns the open patches with their files and the target marked", async () => {
	const { isError, text } = await call("list_patches", {});
	expect({ isError, patches: JSON.parse(text).patches }).toEqual({ isError: false, patches: patchesOnDisk });
});

test("select_patch sends the title, or null to follow focus again, and reports a refusal", async () => {
	seen.length = 0;
	expect(JSON.parse((await call("select_patch", { title: "other" })).text)).toEqual({ patches: patchesOnDisk });
	expect((await call("select_patch", { title: null })).isError).toBe(false);
	expect(seen.map((c) => [c.title, c.path])).toEqual([
		["other", null],
		[null, null],
	]);
	expect(await call("select_patch", { title: "gone" })).toEqual({
		isError: true,
		text: 'No open patch is titled "gone".',
	});
});

test("open_subpatcher and close_subpatcher answer with the level they arrive at", async () => {
	seen.length = 0;
	const opened = JSON.parse((await call("open_subpatcher", { id: "voice" })).text);
	expect(opened).toMatchObject({ patch: "demo", path: ["voice"], objects: [{ id: "in", text: "inlet" }] });
	const closed = JSON.parse((await call("close_subpatcher", {})).text);
	expect(closed).toMatchObject({ patch: "demo", path: [] });
	expect(closed.objects).toHaveLength(3);
	expect(seen.map((c) => c.type)).toEqual(["open_subpatcher", "close_subpatcher"]);
	expect(seen[0]?.id).toBe("voice");
});

test("open_subpatcher passes on the refusal for a box that is not a subpatcher", async () => {
	expect(await call("open_subpatcher", { id: "osc" })).toEqual({ isError: true, text: "osc is not a subpatcher" });
});

test("get_project_files gives the paths on disk", async () => {
	const { isError, text } = await call("get_project_files", {});
	expect(isError).toBe(false);
	expect(JSON.parse(text)).toEqual({
		patch: { title: "demo", path: "/Volumes/No Such Disk/shows/demo.maxpat", unsaved: true },
		project: null,
		abstractions: [{ path: "/Volumes/No Such Disk/shows/voice.maxpat", unsaved: false }],
		scripts: [{ object: "node.script", file: "a.mjs", path: null, patcher: null, running: false }],
	});
});

test("save_patch passes on the bridge's refusal; the tools that need a file on disk refuse without one", async () => {
	seen.length = 0;
	expect(await call("save_patch", {})).toEqual({ isError: true, text: UNSAVED });
	expect((await call("reload_patch", {})).text).toContain("is not on disk any more");
	expect((await call("open_patch", { path: "/no/such.maxpat" })).text).toContain("There is no file");
	expect((await call("restart_script", { path: "/no/such.mjs" })).text).toContain("existing file");
	expect(seen.map((c) => c.type)).toEqual(["get_files", "save_patch", "get_files"]);
});

function reset(state: Partial<typeof audio>): void {
	Object.assign(audio, { metering: true, dsp: true, reading: false, cut: false, switching: 0 }, state);
	seen.length = 0;
	seenAt.length = 0;
}
const types = () => seen.map((c) => c.type);

test("measure_audio starts a reading, reads it 1 s later by default and adds dBFS and findings", async () => {
	reset({});
	const { isError, text } = await call("measure_audio", {});
	expect(isError).toBe(false);
	expect(JSON.parse(text)).toEqual({
		dsp: true,
		seconds: 1,
		channels: [
			{ channel: 1, peak: 1, rms: 0.5, peak_dbfs: 0, rms_dbfs: -6 },
			{ channel: 2, peak: 0, rms: 0, peak_dbfs: null, rms_dbfs: null },
		],
		findings: ["Clipping: channel 1 peaks at or above 1.0 (0 dBFS).", "Channel 2 is silent while another is not."],
	});
	expect(seen.map((c) => [c.type, c.seconds])).toEqual([
		["measure_audio", 1],
		["measure_audio", 1],
	]);
	expect((seenAt[1] ?? 0) - (seenAt[0] ?? 0)).toBeGreaterThanOrEqual(1000);
});

test("measure_audio waits for the time it is asked for", async () => {
	reset({});
	expect(JSON.parse((await call("measure_audio", { seconds: 0.2 })).text).seconds).toBe(0.2);
	expect((seenAt[1] ?? 0) - (seenAt[0] ?? 0)).toBeGreaterThanOrEqual(200);
});

test("measure_audio fails when the reading it started was not the one it got", async () => {
	reset({ cut: true });
	const { isError, text } = await call("measure_audio", { seconds: 0.2 });
	expect(isError).toBe(true);
	expect(text).toContain("cut short");
	expect(types()).toEqual(["measure_audio", "measure_audio"]);
});

test("measure_audio answers at once when audio is off", async () => {
	reset({ dsp: false });
	const { isError, text } = await call("measure_audio", { seconds: 5 });
	expect(isError).toBe(false);
	expect(JSON.parse(text)).toMatchObject({
		dsp: false,
		seconds: 0,
		findings: ["Audio is off: nothing was measured. Turn it on with set_audio."],
	});
	expect(types()).toEqual(["measure_audio"]);
});

test("measure_audio refuses a duration outside 0.2–5 s without asking Max", async () => {
	reset({});
	expect((await call("measure_audio", { seconds: 30 })).isError).toBe(true);
	expect((await call("measure_audio", { seconds: 0.1 })).isError).toBe(true);
	expect(seen).toEqual([]);
});

test("measure_audio fails with a hint when the bridge has no meters", async () => {
	reset({ metering: false, dsp: false });
	const { isError, text } = await call("measure_audio", {});
	expect(isError).toBe(true);
	expect(text).toContain("can't measure audio or switch it: it is a bare [v8 max_assistant.bridge.js]");
	expect(types()).toEqual(["measure_audio"]);
});

test("set_audio asks Max, waits for the switch and answers with the state reached", async () => {
	reset({ dsp: false });
	expect(await call("set_audio", { on: true })).toEqual({ isError: false, text: '{"dsp":true}' });
	expect(await call("set_audio", { on: false })).toEqual({ isError: false, text: '{"dsp":false}' });
	const once = ["get_audio", "set_audio", "get_audio", "get_audio"];
	expect(types()).toEqual([...once, ...once]);
	expect(seen.filter((c) => c.type === "set_audio").map((c) => c.on)).toEqual([true, false]);
});

test("set_audio leaves audio alone when it is already in the state asked for", async () => {
	reset({});
	expect(await call("set_audio", { on: true })).toEqual({ isError: false, text: '{"dsp":true}' });
	expect(types()).toEqual(["get_audio"]);
});

test("set_audio fails with a hint, and switches nothing, when the bridge cannot read the audio state", async () => {
	reset({ metering: false, dsp: false });
	const { isError, text } = await call("set_audio", { on: true });
	expect(isError).toBe(true);
	expect(text).toContain("can't measure audio or switch it");
	expect(types()).toEqual(["get_audio"]);
});
