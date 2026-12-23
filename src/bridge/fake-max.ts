/**
 * Test-only: a Max for the built bridge script, as far as the bridge uses it.
 * It does what Max 9.2.2 was seen to do:
 *  - a box and a patcher are the same object every time; reading a file again
 *    gives the patch other boxes, and what was closed or replaced must not be
 *    touched (here that throws; asking the `filepath` of a closed patch prints
 *    14 lines);
 *  - a patcher or a box put into a Global is not === itself any more: here
 *    that throws as well;
 *  - max.frontpatcher is null while Max is in the background, and the windows
 *    can only be walked from one to the back.
 */

import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import type { BridgeCommand, BridgeCommands, BridgeReply } from "../shared/bridge-contract.ts";

/** Inlets and outlets of the objects this Max knows. */
const OBJECTS = new Map([
	["button", [1, 1]],
	["cycle~", [2, 1]],
	["*~", [2, 1]],
	["dac~", [2, 0]],
	["scale", [6, 1]],
	["print", [1, 0]],
	["p", [1, 1]],
	["v8", [1, 1]],
	["message", [2, 1]],
	["comment", [1, 0]],
	["console", [0, 3]],
	["peakamp~", [1, 1]],
]);

interface Cord {
	src: FakeBox;
	outlet: number;
	dst: FakeBox;
	inlet: number;
}

export class FakeBox {
	readonly inside: FakePatcher | null;
	readonly typed: string;
	/** The text of a message or a comment */
	shown: string | null = null;
	/** The atoms of `set` */
	set: unknown[] | null = null;
	varname = "";
	rect: [number, number, number, number];
	readonly selected = 0;
	private kind: string;
	private owner: FakePatcher | null = null;

	constructor(typed: string, x: number, inside: FakePatcher | null) {
		const [name = ""] = typed.replace(/["\\]/g, "").split(" ");
		this.typed = typed;
		this.inside = inside;
		this.kind = inside ? "jpatcher" : OBJECTS.has(name) ? name : "jbogus";
		this.rect = [x, 0, x + 50, 22];
		if (inside) inside.box = this;
	}
	putInto(patcher: FakePatcher | null): void {
		this.owner = patcher;
		if (this.inside) this.inside.parentpatcher = patcher;
	}
	get patcher(): FakePatcher {
		if (!this.owner) throw new Error(`touched a box that is gone: ${this.typed}`);
		return this.owner;
	}
	get maxclass(): string {
		return this.patcher && this.kind;
	}
	get boxtext(): string {
		return this.kind === "message" ? "" : (this.shown ?? this.typed);
	}
	get patchcords() {
		const { cords } = this.patcher;
		const connection = ({ src, outlet, dst, inlet }: Cord) => ({
			srcobject: src,
			srcoutlet: outlet,
			dstobject: dst,
			dstinlet: inlet,
		});
		return {
			inputs: cords.filter(({ dst }) => dst === this).map(connection),
			outputs: cords.filter(({ src }) => src === this).map(connection),
		};
	}
	/** An attribute in place of a text: Max makes no box of it. */
	spoil(): void {
		this.kind = "jbogus";
	}
	getattr(): null {
		return null;
	}
	message(name: string, ...atoms: unknown[]): void {
		if (this.patcher && name === "set") this.set = atoms;
	}
	subpatcher(): FakePatcher | null {
		return this.patcher && this.inside;
	}
}

export class FakePatcher {
	readonly name: string;
	path: string;
	boxes: FakeBox[] = [];
	cords: Cord[] = [];
	box: FakeBox | null = null;
	parentpatcher: FakePatcher | null = null;
	/** Messages it got */
	readonly got: string[] = [];
	dirty: 0 | 1 = 0;
	private title: string;
	private isClosed = false;

	constructor(name = "", path = "", boxes: FakeBox[] = []) {
		this.name = name;
		this.title = name;
		this.path = path;
		this.fill(boxes);
	}
	/** Max reads the file again. */
	fill(boxes: FakeBox[]): void {
		for (const box of this.boxes) box.putInto(null);
		this.boxes = boxes;
		this.cords = [];
		for (const box of boxes) box.putInto(this);
	}
	close(): void {
		windows = windows.filter((other) => other !== this);
		this.fill([]);
		this.isClosed = true;
	}
	private open(): this {
		if (this.isClosed) throw new Error(`touched a closed patch: ${this.name}`);
		return this;
	}
	get filepath(): string | undefined {
		if (!this.isClosed) return this.path;
		printed.lines += 14;
		return undefined;
	}
	get wind() {
		const patcher = this.open();
		return {
			get title() {
				return patcher.title;
			},
			set title(title: string) {
				patcher.title = title;
			},
			get visible() {
				return windows.includes(patcher) ? 1 : 0;
			},
			get next(): object | null {
				const at = windows.indexOf(patcher);
				return at < 0 ? null : (windows[at + 1]?.wind ?? null);
			},
			assoc: patcher,
			dirty: patcher.dirty,
			location: [0, 0, 0, 0],
		};
	}
	apply(fn: (box: FakeBox) => boolean): void {
		for (const box of [...this.open().boxes]) fn(box);
	}
	getnamed(name: string): FakeBox | null {
		return this.open().boxes.find((box) => box.varname === name) ?? null;
	}
	newdefault(x: number, y: number, text: string, ...args: string[]): FakeBox {
		const inside = text.startsWith("p ") ? new FakePatcher(text.slice(2)) : null;
		const box = new FakeBox(text, x, inside);
		box.rect = [x, y, x + 50, y]; // no height until it is drawn
		const [attribute, value = ""] = args;
		if (attribute === "@text") box.shown = value;
		if (value.startsWith("@")) box.spoil();
		this.open().boxes.push(box);
		box.putInto(this);
		return box;
	}
	remove(box: FakeBox): void {
		this.open().boxes = this.boxes.filter((other) => other !== box);
		this.cords = this.cords.filter(({ src, dst }) => src !== box && dst !== box);
		box.putInto(null);
	}
	/** A port that does not exist is ignored without a word. */
	connect(src: FakeBox, outlet: number, dst: FakeBox, inlet: number): void {
		const [, outlets = 1] = OBJECTS.get(src.maxclass) ?? [];
		const [inlets = 1] = OBJECTS.get(dst.maxclass) ?? [];
		if (outlet < outlets && inlet < inlets) this.open().cords.push({ src, outlet, dst, inlet });
	}
	disconnect(src: FakeBox, outlet: number, dst: FakeBox, inlet: number): void {
		const isIt = (cord: Cord) => cord.src === src && cord.outlet === outlet && cord.dst === dst && cord.inlet === inlet;
		this.cords = this.open().cords.filter((cord) => !isIt(cord));
	}
	message(name: string): void {
		this.open().got.push(name);
		if (name === "dirty") this.dirty = 1;
		if (name === "wclose") this.close();
		if (name === "front") windows.push(this);
	}
}

export const PACKAGE = "HD:/package";
export const TOKEN = "t".repeat(64);
/** What was printed as errors in the Max console */
export const printed = { lines: 0 };
/** What was sent to Max itself with `messnamed`: receiver, selector, arguments */
export const sent: unknown[][] = [];
/** The files on disk, by path */
export const files = new Map<string, string>();
/** The ports something listens on; those of another program are put here by the test */
export const ports = new Set<number>();
let windows: FakePatcher[] = []; // front to back
let front: FakePatcher | null = null;
let stored: Record<string, unknown> = {}; // the Global of all bridges
const tasks = new Set<() => void>();

/** A Max that was just started: these windows, front to back, and Max in the background. */
export function startMax(...open: FakePatcher[]): void {
	windows = open;
	front = null;
	stored = {};
	printed.lines = 0;
	sent.length = 0;
	for (const started of [files, ports, tasks]) started.clear();
	files.set(`${PACKAGE}/javascript/max_assistant.bridge.js`, "");
	files.set(`${PACKAGE}/.bridge-token`, TOKEN);
}

/** A window opens while Max is in the background: in front of all, or behind `behind`. */
export function openWindow(patch: FakePatcher, behind: FakePatcher | null): void {
	windows.splice(behind ? windows.indexOf(behind) + 1 : 0, 0, patch);
}

export function tick(): void {
	for (const task of [...tasks]) task();
}

/** The user goes to a window of Max, and back to the agent. */
export function visit(patch: FakePatcher): void {
	windows = [patch, ...windows.filter((other) => other !== patch)];
	front = patch;
	tick();
	front = null;
}

/** The box of the bridge abstraction, to be put into a patch; of what feeds the [v8] in it, only these objects. */
export function bridgeBox(...taps: string[]): FakeBox {
	const path = `${PACKAGE}/patchers/max_assistant.bridge.maxpat`;
	const v8 = new FakeBox("v8 max_assistant.bridge.js", 0, null);
	const abstraction = new FakePatcher("max_assistant.bridge", path, [v8]);
	for (const tap of taps) abstraction.connect(abstraction.newdefault(0, 0, tap), 0, v8, 0);
	return new FakeBox("max_assistant.bridge", 0, abstraction);
}

class FakeFile {
	private readonly path: string;
	readonly isopen: 0 | 1;
	constructor(name: string, access: "read" | "write") {
		this.path = name.includes("/") ? name : `${PACKAGE}/javascript/${name}`;
		if (access === "write" && !files.has(this.path)) files.set(this.path, "");
		this.isopen = files.has(this.path) ? 1 : 0;
	}
	private get text(): string {
		return files.get(this.path) ?? "";
	}
	get foldername(): string {
		return this.path.slice(0, this.path.lastIndexOf("/"));
	}
	set eof(end: number) {
		files.set(this.path, this.text.slice(0, end));
	}
	readstring(count: number): string {
		return this.text.slice(0, count);
	}
	writestring(text: string): void {
		files.set(this.path, text + this.text.slice(text.length));
	}
	close(): void {}
}

function assertData(value: unknown): void {
	if (value instanceof FakePatcher || value instanceof FakeBox) throw new Error("a live object in a Global");
	if (Array.isArray(value)) value.forEach(assertData);
}

const built = await Bun.build({
	entrypoints: [join(import.meta.dir, "bridge.ts")],
	format: "iife",
	packages: "external",
});
const script = (await Promise.all(built.outputs.map((output) => output.text()))).join("\n");

interface Answer {
	status: number;
	/** As JSON */
	body: string;
}

/** The script loads in the [v8] of the abstraction `host`, or in the bare [v8] `host`, with these arguments. */
export function startBridge(host: FakeBox, ...args: string[]) {
	const v8 = host.inside?.boxes[0] ?? host;
	let handler = (_req: object, _res: object): Promise<void> | undefined => undefined;
	const http = {
		createServer(fn: typeof handler) {
			handler = fn;
			let listensOn: number | null = null;
			let onError = (_error: Error): void => {};
			return {
				get listening() {
					return listensOn !== null;
				},
				on(_event: "error", listener: typeof onError) {
					onError = listener;
				},
				listen(port: number, _host: string, onListening: () => void) {
					if (ports.has(port)) return onError(new Error("EADDRINUSE"));
					ports.add(port);
					listensOn = port;
					onListening();
				},
				close() {
					if (listensOn !== null) ports.delete(listensOn);
					listensOn = null;
				},
			};
		},
	};
	const context = createContext({
		jsarguments: ["max_assistant.bridge.js", ...args],
		box: v8,
		patcher: v8.patcher,
		max: {
			get frontpatcher() {
				return front;
			},
		},
		Patcher: class extends FakePatcher {
			constructor() {
				super();
				this.parentpatcher = v8.patcher;
			}
		},
		File: FakeFile,
		Task: class {
			private readonly fn: () => void;
			constructor(fn: () => void) {
				this.fn = fn;
			}
			repeat() {
				tasks.add(this.fn);
			}
			cancel() {
				tasks.delete(this.fn);
			}
		},
		Global: class {
			constructor() {
				// biome-ignore lint/correctness/noConstructorReturn: every Global of a name is the same storage
				return new Proxy(stored, {
					set(target, key, value) {
						assertData(value);
						return Reflect.set(target, key, value);
					},
				});
			}
		},
		require: () => http,
		post() {},
		messnamed(...message: unknown[]) {
			sent.push(message);
		},
	});
	runInContext(script, context);

	async function send(text: string, token: string): Promise<Answer> {
		const answer: Answer = { status: 0, body: "" };
		const res = {
			writeHead(status: number) {
				answer.status = status;
			},
			end(body: string) {
				answer.body = body;
			},
		};
		await handler(
			{ method: "POST", url: "/command", headers: { "x-bridge-token": token }, text: async () => text },
			res,
		);
		return answer;
	}
	async function call<K extends BridgeCommand>(type: K, params: BridgeCommands[K]["params"]): Promise<BridgeReply<K>> {
		return JSON.parse((await send(JSON.stringify({ type, ...params }), TOKEN)).body);
	}
	return {
		send,
		call,
		/** The result of a command; one that fails throws its error. */
		async run<K extends BridgeCommand>(
			type: K,
			params: BridgeCommands[K]["params"],
		): Promise<BridgeCommands[K]["result"]> {
			const reply = await call(type, params);
			if (!reply.ok) throw new Error(reply.error);
			const { ok, ...result } = reply;
			return result;
		},
		/** The error of a command that has to fail. */
		async refused<K extends BridgeCommand>(type: K, params: BridgeCommands[K]["params"]): Promise<string> {
			const reply = await call(type, params);
			if (reply.ok) throw new Error(`${type} was not refused`);
			return reply.error;
		},
		/** Max says that the patch around the script has loaded. */
		loadbang: (): void => context["loadbang"](),
		/** The box is deleted, its patch closed, or the script about to be loaded again. */
		stop: (): void => context["notifydeleted"](),
	};
}

export type RunningBridge = ReturnType<typeof startBridge>;
