/**
 * Which patch the commands act on, in a fake Max that does what Max 9.2.2 was
 * seen to do: windows and boxes as plain objects, a file that is read again
 * gives the patch other boxes, and a closed patch must not be touched — asking
 * its `filepath` prints 14 lines, anything else throws here.
 */

import { beforeEach, expect, test } from "bun:test";

let errorLines = 0;
let windows: FakePatcher[] = []; // front to back
let front: FakePatcher | null = null; // null: Max is in the background
let tick = (): void => {};

class FakeBox {
	readonly maxclass: string;
	readonly inside: FakePatcher | null;
	readonly boxtext = "";
	varname = "";
	readonly selected = 0;
	readonly patchcords = { inputs: [], outputs: [] };
	readonly rect: number[];
	constructor(maxclass: string, x: number, inside: FakePatcher | null) {
		this.maxclass = maxclass;
		this.inside = inside;
		this.rect = [x, 0, x + 50, 22];
	}
	message(): void {}
	subpatcher(): FakePatcher | null {
		return this.inside;
	}
}

class FakePatcher {
	readonly name: string;
	readonly path: string;
	boxes: FakeBox[];
	box: FakeBox | null = null;
	parentpatcher: FakePatcher | null = null;
	isClosed = false;
	constructor(name = "", path = "", boxes: FakeBox[] = []) {
		this.name = name;
		this.path = path;
		this.boxes = boxes;
	}
	private open(): this {
		if (this.isClosed) throw new Error(`touched a closed patch: ${this.name}`);
		return this;
	}
	get filepath(): string | undefined {
		if (!this.isClosed) return this.path;
		errorLines += 14;
		return undefined;
	}
	get firstobject(): FakeBox | null {
		return this.open().boxes[0] ?? null;
	}
	get wind() {
		const next = () => windows[windows.indexOf(this) + 1]?.wind ?? null;
		return {
			title: this.open().name,
			assoc: this,
			dirty: 0,
			get next(): object | null {
				return next();
			},
		};
	}
	apply(fn: (box: FakeBox) => void): void {
		this.open().boxes.forEach(fn);
	}
	getnamed(name: string): FakeBox | null {
		return this.open().boxes.find((box) => box.varname === name) ?? null;
	}
	newdefault(x: number, _y: number, maxclass: string): FakeBox {
		const box = new FakeBox(maxclass, x, null);
		this.open().boxes.push(box);
		return box;
	}
	message(name: string): void {
		this.open();
		if (name === "wclose") close(this);
	}
}

function close(patch: FakePatcher): void {
	windows = windows.filter((other) => other !== patch);
	patch.isClosed = true;
}
/** The user goes to a window of Max, and back to the agent. */
function visit(patch: FakePatcher): void {
	windows = [patch, ...windows.filter((other) => other !== patch)];
	front = patch;
	tick();
	front = null;
}

const bridge = new FakePatcher("Max Assistant Bridge", "HD:/bridge.maxpat");
const abstraction = new FakePatcher();
abstraction.parentpatcher = bridge;
Object.assign(globalThis, {
	jsarguments: ["max_assistant.bridge.js", "standalone"],
	patcher: abstraction,
	max: {
		get frontpatcher() {
			return front;
		},
	},
	Patcher: FakePatcher,
	Task: class {
		constructor(fn: () => void) {
			tick = fn;
		}
	},
	Global: class {},
	post() {},
	messnamed() {},
});
abstraction.box = new FakeBox("jpatcher", 0, abstraction);
Object.assign(abstraction.box, { patcher: bridge });
// Not a literal: tsc checks these modules with Max's globals, not here (src/bridge/tsconfig.json).
const commands = "./commands.ts";
const { execute } = await import(commands);

const context = () => execute("get_context", {}).context;
const create = () =>
	execute("create_object", { box: "object", atoms: ["button"], text: "", x: 90, y: 0, varname: null });
const REFUSED = { ok: false, error: expect.stringContaining("but it is not open") };
let main = bridge;
let other = bridge;

beforeEach(() => {
	const inside = new FakePatcher("sub", "", [new FakeBox("dac~", 0, null)]);
	main = new FakePatcher("main", "HD:/main.maxpat", [
		new FakeBox("cycle~", 0, null),
		new FakeBox("jpatcher", 60, inside),
	]);
	other = new FakePatcher("other", "HD:/other.maxpat", [new FakeBox("toggle", 0, null)]);
	windows = [bridge, other];
	visit(main); // main, bridge, other
	execute("select_patch", { title: "main", path: null });
	errorLines = 0;
});

test("Max read the file again, out of sight of the bridge: work goes on, with new ids", () => {
	const [old] = context().boxes;
	main.boxes = [new FakeBox("cycle~", 0, null)];
	expect(execute("delete_object", { id: old.id }).error).toContain("the ids may be new");
	expect(context().boxes).toMatchObject([{ maxclass: "cycle~" }]);
	expect(create().ok).toBe(true);
	expect([main.boxes.length, other.boxes.length, errorLines]).toEqual([2, 1, 0]);
});

test("inside [p sub] the level is found again, or one error says that it is gone", () => {
	const again = () => new FakeBox("jpatcher", 60, new FakePatcher("sub", "", [new FakeBox("adc~", 0, null)]));
	expect(execute("open_subpatcher", { id: context().boxes[1].id }).ok).toBe(true);
	main.boxes = [again()];
	expect(context()).toMatchObject({ path: ["sub"], boxes: [{ maxclass: "adc~" }] });
	main.boxes = [new FakeBox("cycle~", 0, null)];
	expect(create().error).toContain("The subpatcher you were in is gone");
	expect(create().context.path).toEqual([]);
	expect(errorLines).toBe(0);
});

test("the chosen patch was closed: refused until its file is open again, never another patch", () => {
	close(main);
	for (let i = 0; i < 3; i++) expect(create()).toEqual(REFUSED);
	expect(execute("list_patches", {}).patches).toEqual([{ title: "other", path: "HD:/other.maxpat", target: false }]);
	visit(other);
	expect(create()).toEqual(REFUSED);
	expect([other.boxes.length, errorLines]).toEqual([1, 14]);
	const reopened = new FakePatcher("main", "HD:/main.maxpat");
	windows = [bridge, reopened];
	expect(create().context.patch).toBe("main");
	expect(reopened.boxes.length).toBe(1);
});

test("close_patch and open_patch keep the target locked to the file, and ask nothing of the closed patch", () => {
	visit(other);
	expect(execute("close_patch", {})).toEqual({ ok: true, path: "HD:/main.maxpat" });
	expect(create()).toEqual(REFUSED);
	execute("open_patch", { path: "HD:/new.maxpat" });
	expect(create()).toEqual(REFUSED);
	windows.push(new FakePatcher("new", "HD:/new.maxpat"));
	expect(create().context.patch).toBe("new");
	expect([other.boxes.length, errorLines]).toEqual([1, 0]);
});

test("following the focus: the patch the user was in, also of two new ones", () => {
	const [one, two] = [new FakePatcher("Untitled"), new FakePatcher("Untitled")];
	visit(one);
	visit(two);
	execute("select_patch", { title: null, path: null });
	create();
	create();
	expect([one.boxes.length, two.boxes.length]).toEqual([0, 2]);
	close(two);
	expect(create()).toEqual(REFUSED);
	visit(one);
	expect(create().ok).toBe(true);
	expect([one.boxes.length, errorLines]).toEqual([1, 14]);
});

test("a patch that is not the target closes without a line in the console", () => {
	visit(other);
	close(other);
	visit(main);
	expect(create().ok).toBe(true);
	expect(errorLines).toBe(0);
});
