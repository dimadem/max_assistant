/** Bridges in patches: one embedded in the patch it edits, and several in one Max. */

import { beforeEach, describe, expect, test } from "bun:test";
import {
	bridgeBox,
	FakeBox,
	FakePatcher,
	openWindow,
	type RunningBridge,
	startBridge,
	startMax,
	tick,
	visit,
} from "./fake-max.ts";

const BUTTON = { box: "object", text: "button", name: "bridge", x: 90, y: 0 } as const;
const titles = async (bridge: RunningBridge) =>
	(await bridge.run("list_patches", {})).patches.map(({ title }) => title);

describe("embedded in the patch it edits", () => {
	let bridge: RunningBridge;
	let host: FakeBox;
	let show: FakePatcher;
	beforeEach(() => {
		host = bridgeBox();
		host.varname = "bridge";
		show = new FakePatcher("show", "HD:/show.maxpat", [host, new FakeBox("cycle~", 60, null)]);
		const other = new FakePatcher("other", "HD:/other.maxpat");
		startMax(other, show);
		bridge = startBridge(host);
		visit(other);
	});

	test("that patch is the target wherever the user is, and the only one", async () => {
		const reply = await bridge.run("create_objects", { objects: [BUTTON], connections: [] });
		expect(reply.context).toMatchObject({ patch: { title: "show", path: "HD:/show.maxpat" }, level: [] });
		expect(show.boxes.length).toBe(3);
		expect((await bridge.run("list_patches", {})).patches).toEqual([
			{ title: "show", path: "HD:/show.maxpat", target: true },
		]);
		expect(await bridge.refused("select_patch", { title: "other", path: null })).toContain("no other patch");
		expect(await bridge.refused("close_patch", {})).toContain("would close with it");
	});

	test("its own box is not shown and can't be touched, and its name stays taken", async () => {
		const { objects, context } = await bridge.run("create_objects", {
			objects: [BUTTON],
			connections: [{ from: "bridge_2", outlet: 0, to: "bridge", inlet: 0 }],
		});
		expect(objects).toEqual([{ name: "bridge", id: "bridge_2" }]);
		expect(context.boxes.map(({ id }) => id)).toEqual([expect.stringMatching(/^obj-/), "bridge_2"]);
		await bridge.run("delete_object", { id: "bridge_2" });
		expect(await bridge.refused("delete_object", { id: "bridge" })).toBe("object not found: bridge");
		expect(show.boxes[0]).toBe(host);
	});

	test("in the Extras patcher inside a bpatcher it is embedded all the same", async () => {
		const inner = bridgeBox();
		const extras = new FakePatcher("Max Assistant Bridge", "HD:/bridge.maxpat", [inner]);
		const around = new FakePatcher("around", "HD:/around.maxpat", [new FakeBox("bpatcher", 0, extras)]);
		startMax(around);
		bridge = startBridge(inner, "standalone");
		expect((await bridge.run("get_context", {})).context).toMatchObject({ patch: { title: "around" }, boxes: [] });
	});
});

test("the console and the audio need what the abstraction puts around the [v8]", async () => {
	const start = (host: FakeBox) => {
		startMax(new FakePatcher("show", "HD:/show.maxpat", [host]));
		return startBridge(host);
	};
	const bare = start(bridgeBox());
	const [consoleError, audioError] = [
		"can't read the Max console: it is a bare [v8",
		"can't measure audio or switch it: it is a bare [v8",
	];
	expect(await bare.refused("get_console", { after: 0 })).toContain(consoleError);
	expect(await bare.refused("measure_audio", { seconds: 1 })).toContain(audioError);
	expect(await bare.refused("get_audio", {})).toContain(audioError);
	const tapped = start(bridgeBox("console", "peakamp~"));
	expect(await tapped.run("get_console", { after: 0 })).toEqual({ entries: [], next: 0 });
	expect(await tapped.run("measure_audio", { seconds: 1 })).toMatchObject({ dsp: false, seconds: 0 });
	expect(await tapped.run("get_audio", {})).toEqual({ dsp: false });
});

describe("several bridges in one Max", () => {
	const saved = (host: FakeBox) => new FakePatcher("show", "HD:/show.maxpat", [host]);
	function startStandalone(...others: FakePatcher[]): RunningBridge {
		const host = bridgeBox();
		startMax(new FakePatcher("Max Assistant Bridge", "HD:/bridge.maxpat", [host]), ...others);
		return startBridge(host, "standalone");
	}

	test("a patch that hosts another bridge is no target, until that bridge is gone", async () => {
		const host = bridgeBox();
		const other = new FakePatcher("other", "HD:/other.maxpat");
		const standalone = startStandalone(saved(host), other);
		const embedded = startBridge(host);
		tick();
		expect(await titles(standalone)).toEqual(["other"]);
		embedded.stop();
		expect(await titles(standalone)).toEqual(["show", "other"]);
	});

	test("one without a file is known by its title, and by its file once it has one", async () => {
		const host = bridgeBox();
		const draft = new FakePatcher("Untitled", "", [host]);
		const standalone = startStandalone(draft, new FakePatcher("Untitled 2"));
		startBridge(host);
		tick();
		expect(await titles(standalone)).toEqual(["Untitled 2"]);
		draft.path = "HD:/draft.maxpat";
		draft.wind.title = "draft";
		tick();
		openWindow(new FakePatcher("Untitled"), draft);
		expect(await titles(standalone)).toEqual(["Untitled", "Untitled 2"]);
	});
});
