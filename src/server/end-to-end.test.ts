/** The real tools on the real bridge, which runs in a fake Max. */

import { expect, test } from "bun:test";
import { bridgeBox, FakePatcher, startBridge, startMax, visit } from "../bridge/fake-max.ts";
import { openServer } from "./test-client.ts";

test("an agent builds, connects and deletes, works in a subpatcher, and loses it", async () => {
	const host = bridgeBox();
	startMax(new FakePatcher("Max Assistant Bridge", "HD:/bridge.maxpat", [host]));
	const bridge = startBridge(host, "standalone");
	const main = new FakePatcher("main", "No Such Disk:/main.maxpat");
	visit(main);
	const { call } = await openServer(bridge, "2025-11-25");
	const run = async (name: string, args: object) => {
		const { isError, text } = await call(name, args);
		if (isError) throw new Error(text);
		return JSON.parse(text);
	};
	const top = { patch: { title: "main", path: "/Volumes/No Such Disk/main.maxpat" }, level: [] };
	const inSub = { ...top, level: ["voice"] };
	const cord = { from: "osc", outlet: 0, to: "out", inlet: 1 };

	const objects = [
		{ name: "osc", text: "cycle~ 440" },
		{ name: "out", text: "dac~" },
		{ name: "sub", text: "p voice" },
	];
	expect(await run("create_objects", { objects, connections: [{ ...cord, inlet: 0 }] })).toEqual({
		...top,
		objects: objects.map(({ name }) => ({ name, id: name })),
		connected: 1,
		failed: { objects: [], connections: [] },
	});
	expect(await run("connect_objects", cord)).toEqual(top);
	expect(await run("get_object_connections", { id: "osc" })).toMatchObject({
		object: { text: "cycle~ 440" },
		outputs: [{ ...cord, inlet: 0 }, cord],
	});
	expect((await call("connect_objects", { ...cord, outlet: 7 })).text).toContain("Max refused the cord");
	expect(await run("disconnect_objects", cord)).toEqual(top);

	expect(await run("open_subpatcher", { id: "sub" })).toEqual({ ...inSub, objects: [], connections: [] });
	expect(await run("create_objects", { objects: [{ name: "gain", text: "*~ 0.5" }] })).toMatchObject(inSub);
	expect(await run("delete_object", { id: "gain" })).toEqual(inSub);

	main.fill([]); // Max reads the file again, and there is no such subpatcher in it
	const lost = await call("create_objects", { objects: [{ text: "button" }] });
	expect(lost).toEqual({ isError: true, text: expect.stringContaining("The subpatcher you were in is gone") });
	expect(await run("get_patch_context", {})).toEqual({ ...top, objects: [], connections: [] });
	expect(await run("list_patches", {})).toEqual({ patches: [{ ...top.patch, target: true }] });
});
