/**
 * The tools as a client calls them, in the process of the test, against a fake
 * bridge.
 */

import { beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import type { Box, PatchContext } from "../shared/patch.ts";
import { fakeBridge } from "./fake-bridge.ts";
import { MAX_REFPAGES } from "./max-docs.ts";
import { openServer } from "./test-client.ts";

process.env["MAX_ALLOW_SCRIPTS"] = ""; // whatever the shell has

const REFUSED_CORD = "Max refused the cord";
const UNSAVED = "Edits in Max that are not saved would be lost: demo.maxpat";
const SILENT = { peak: 0, rms: 0 };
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
const demo = { title: "demo", path: "No Such Disk:/shows/demo.maxpat" };
const demoOnDisk = { title: "demo", path: "/Volumes/No Such Disk/shows/demo.maxpat" };
const context: PatchContext = {
	patch: demo,
	level: [],
	boxes: [box("osc", "cycle~ 440"), box("out", "dac~"), { ...box("voice", "p voice"), subpatcher: true }],
	connections: [],
};
const inside: PatchContext = { patch: demo, level: ["voice"], boxes: [box("in", "inlet")], connections: [] };
const other = { title: "other", path: null, target: false };
const patches = [{ ...demo, target: true }, other];
const patchesOnDisk = [{ ...demoOnDisk, target: true }, other];

// Creates every object it is asked for and refuses every patchcord; it knows two patches, one of them with unsaved
// edits, and one subpatcher.
const bridge = fakeBridge({
	get_context: () => ({ ok: true, context, note: null }),
	measure_audio: () => ({ ok: true, dsp: false, seconds: 0, channels: [SILENT, SILENT] }),
	list_patches: () => ({ ok: true, patches }),
	select_patch: ({ title }) =>
		title === "gone" ? { ok: false, error: 'No open patch is titled "gone".' } : { ok: true, patches },
	get_files: () => ({
		ok: true,
		patch: { ...demo, unsaved: true },
		patchers: [{ path: "No Such Disk:/shows/voice.maxpat", unsaved: false }],
		scripts: [{ object: "node.script", file: "a.mjs", patcher: null, found: null, running: false }],
	}),
	save_patch: () => ({ ok: false, error: UNSAVED }),
	open_subpatcher: ({ id }) =>
		id === "voice" ? { ok: true, context: inside } : { ok: false, error: `${id} is not a subpatcher` },
	close_subpatcher: () => ({ ok: true, context }),
	connect_objects: () => ({ ok: false, error: REFUSED_CORD }),
	disconnect_objects: () => ({ ok: true, context: inside }),
	delete_object: () => ({ ok: true, context: inside }),
	create_objects: ({ objects, connections }) => ({
		ok: true,
		objects: objects.map(({ name }) => ({ name, id: name ?? "mcp" })),
		connected: 0,
		failed: { objects: [], connections: connections.map((cord) => ({ ...cord, error: REFUSED_CORD })) },
		context,
	}),
});

const { call } = await openServer(bridge, "2025-11-25");
beforeEach(() => {
	bridge.seen.length = 0;
});

test("create_objects sends the text as it is, asks nothing first, and says where the boxes went", async () => {
	const objects = [{ text: "scale 0 127 0. 1.", name: "map", x: 5 }, { text: "message 0. $1, bang" }];
	const { isError, text } = await call("create_objects", { objects });
	expect(isError).toBe(false);
	expect(JSON.parse(text)).toEqual({
		patch: demoOnDisk,
		level: [],
		objects: [
			{ name: "map", id: "map" },
			{ name: null, id: "mcp" },
		],
		connected: 0,
		failed: { objects: [], connections: [] },
	});
	expect(bridge.seen).toEqual([
		{
			type: "create_objects",
			params: {
				objects: [
					{ box: "object", text: "scale 0 127 0. 1.", name: "map", x: 5, y: null },
					{ box: "message", text: "0. $1, bang", name: null, x: null, y: null },
				],
				connections: [],
			},
		},
	]);
});

test("create_objects refuses only the code box and builds the rest", async () => {
	const { isError, text } = await call("create_objects", {
		objects: [
			{ name: "code", text: "node.script evil.js" },
			{ name: "gain", text: "*~ 0.5" },
		],
	});
	expect(isError).toBe(true);
	expect(JSON.parse(text)).toMatchObject({
		error: "1 item(s) failed — see failed",
		patch: demoOnDisk,
		level: [],
		objects: [{ name: "gain", id: "gain" }],
		failed: { objects: [{ name: "code", error: expect.stringContaining("by hand") }], connections: [] },
	});
	expect(bridge.seen).toMatchObject([{ type: "create_objects", params: { objects: [{ name: "gain" }] } }]);
});

test("create_objects with every box refused, or with nothing to do, never reaches Max", async () => {
	const cord = { from: "osc", outlet: 0, to: "b", inlet: 0 };
	const { isError, text } = await call("create_objects", {
		objects: [{ text: "js evil.js" }, { name: "b", text: "mxj Evil" }],
		connections: [cord],
	});
	expect(isError).toBe(true);
	expect(JSON.parse(text)).toMatchObject({
		error: "3 item(s) failed — see failed",
		failed: { objects: [{ name: null }, { name: "b" }], connections: [cord] },
	});
	expect(await call("create_objects", {})).toEqual({
		isError: true,
		text: "Nothing to create: give `objects`, `connections` or both.",
	});
	expect(bridge.seen).toEqual([]);
});

test("disconnect_objects and delete_object say which level of which patch they changed", async () => {
	const there = { isError: false, text: JSON.stringify({ patch: demoOnDisk, level: ["voice"] }) };
	expect(await call("disconnect_objects", { from: "osc", outlet: 0, to: "out", inlet: 0 })).toEqual(there);
	expect(await call("delete_object", { id: "in" })).toEqual(there);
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

withMax("create_objects: refused cords are structured and hinted", async () => {
	const { isError, text } = await call("create_objects", {
		objects: [{ name: "osc", text: "cycle~ 440" }],
		connections: [{ from: "osc", outlet: 1, to: "out", inlet: 0 }],
	});
	expect(isError).toBe(true);
	const error = JSON.parse(text);
	expect(error.failed.connections).toEqual([{ from: "osc", outlet: 1, to: "out", inlet: 0, error: REFUSED_CORD }]);
	expect(Object.keys(error.ports.outlets)).toEqual(["cycle~"]);
	expect(Object.keys(error.ports.inlets)).toEqual(["dac~"]);
});

test("get_patch_context names the patch and the level, and marks only the boxes that are subpatchers", async () => {
	const patch = JSON.parse((await call("get_patch_context", {})).text);
	expect(patch).toMatchObject({ patch: demoOnDisk, level: [] });
	expect(patch.objects.map((o: object) => "subpatcher" in o)).toEqual([false, false, true]);
	expect(patch.objects[2]).toMatchObject({ id: "voice", subpatcher: true });
});

test("get_object_connections says which level of which patch the object is on, or is not", async () => {
	const place = { patch: demoOnDisk, level: [] };
	const found = await call("get_object_connections", { id: "osc" });
	expect(JSON.parse(found.text)).toEqual({ ...place, object: expect.any(Object), inputs: [], outputs: [] });
	const { isError, text } = await call("get_object_connections", { id: "gone" });
	expect(isError).toBe(true);
	expect(JSON.parse(text)).toEqual({ ...place, error: 'Object "gone" not found. Ids: osc, out, voice' });
});

test("list_patches returns the open patches with their files and the target marked", async () => {
	const { isError, text } = await call("list_patches", {});
	expect({ isError, patches: JSON.parse(text).patches }).toEqual({ isError: false, patches: patchesOnDisk });
});

test("select_patch sends the title, or null to follow focus again, and reports a refusal", async () => {
	expect(JSON.parse((await call("select_patch", { title: "other" })).text)).toEqual({ patches: patchesOnDisk });
	expect((await call("select_patch", { title: null })).isError).toBe(false);
	expect(bridge.seen.map(({ params }) => params)).toEqual([
		{ title: "other", path: null },
		{ title: null, path: null },
	]);
	expect(await call("select_patch", { title: "gone" })).toEqual({
		isError: true,
		text: 'No open patch is titled "gone".',
	});
});

test("open_subpatcher and close_subpatcher answer with the level they arrive at", async () => {
	const opened = JSON.parse((await call("open_subpatcher", { id: "voice" })).text);
	expect(opened).toMatchObject({ patch: demoOnDisk, level: ["voice"], objects: [{ id: "in", text: "inlet" }] });
	const closed = JSON.parse((await call("close_subpatcher", {})).text);
	expect(closed).toMatchObject({ patch: demoOnDisk, level: [] });
	expect(closed.objects).toHaveLength(3);
	expect(bridge.seen).toEqual([
		{ type: "open_subpatcher", params: { id: "voice" } },
		{ type: "close_subpatcher", params: {} },
	]);
});

test("open_subpatcher passes on the refusal for a box that is not a subpatcher", async () => {
	expect(await call("open_subpatcher", { id: "osc" })).toEqual({ isError: true, text: "osc is not a subpatcher" });
});

test("get_project_files gives the paths on disk", async () => {
	const { isError, text } = await call("get_project_files", {});
	expect(isError).toBe(false);
	expect(JSON.parse(text)).toEqual({
		patch: { ...demoOnDisk, unsaved: true },
		project: null,
		abstractions: [{ path: "/Volumes/No Such Disk/shows/voice.maxpat", unsaved: false }],
		scripts: [{ object: "node.script", file: "a.mjs", path: null, patcher: null, running: false }],
	});
});

test("save_patch passes on the bridge's refusal; the tools that need a file on disk refuse without one", async () => {
	expect(await call("save_patch", {})).toEqual({ isError: true, text: UNSAVED });
	expect((await call("reload_patch", {})).text).toContain("is not on disk any more");
	expect((await call("open_patch", { path: "/no/such.maxpat" })).text).toContain("There is no file");
	expect((await call("restart_script", { path: "/no/such.mjs" })).text).toContain("existing file");
	expect(bridge.types()).toEqual(["get_files", "save_patch", "get_files"]);
});

test("measure_audio lasts 1 s when nothing else is asked for, and refuses what is outside 0.2–5 s", async () => {
	expect((await call("measure_audio", {})).isError).toBe(false);
	expect((await call("measure_audio", { seconds: 30 })).isError).toBe(true);
	expect((await call("measure_audio", { seconds: 0.1 })).isError).toBe(true);
	expect(bridge.seen).toEqual([{ type: "measure_audio", params: { seconds: 1 } }]);
});
