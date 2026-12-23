/**
 * The HTTP transport of the built script in a fake Max: `File` on a real
 * folder, and an "http" that hands over the request handler instead of
 * listening. In a context of its own, which has no other "http" to listen with.
 */

import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { runInNewContext } from "node:vm";
import { BRIDGE_VERSION } from "../shared/bridge-contract.ts";

const root = mkdtempSync(join(tmpdir(), "package-"));
const scripts = join(root, "javascript"); // on Max's search path
const tokenPath = join(root, ".bridge-token");
mkdirSync(scripts);
writeFileSync(join(scripts, "max_assistant.bridge.js"), "");

class FakeFile {
	readonly path: string;
	readonly isopen: 0 | 1;
	eof = 0;
	constructor(name: string, access: "read" | "write") {
		this.path = isAbsolute(name) ? name : join(scripts, name);
		this.isopen = access === "write" || existsSync(this.path) ? 1 : 0;
	}
	get foldername(): string {
		return dirname(this.path);
	}
	readstring(count: number): string {
		return readFileSync(this.path, "utf-8").slice(0, count);
	}
	writestring(text: string): void {
		writeFileSync(this.path, text);
	}
	close(): void {}
}

type Handler = (req: object, res: object) => Promise<void> | undefined;
let handler: Handler = () => undefined;
const http = {
	createServer(fn: Handler) {
		handler = fn;
		return { listening: true, on() {}, listen: (_port: number, _host: string, done: () => void) => done(), close() {} };
	},
};

const built = await Bun.build({
	entrypoints: [join(import.meta.dir, "bridge.ts")],
	format: "iife",
	packages: "external",
});
for (const script of built.outputs)
	runInNewContext(await script.text(), {
		jsarguments: ["max_assistant.bridge.js", "http"],
		box: { patchcords: { inputs: [] } },
		post() {},
		require: () => http,
		Global: class {},
		Task: class {
			repeat() {}
		},
		File: FakeFile,
	});

/** Status and body of the answer to a command the bridge does not know: 200 when it was let in. */
async function send(token: string): Promise<{ status: number; error: string }> {
	let status = 0;
	let error = "";
	const res = {
		writeHead(code: number) {
			status = code;
		},
		end(body: string) {
			error = JSON.parse(body).error;
		},
	};
	const headers = { "x-bridge-token": token };
	await handler({ method: "POST", url: "/command", headers, text: async () => '{"type":"nope"}' }, res);
	return { status, error };
}

beforeEach(() => rmSync(tokenPath, { force: true }));

test(".bridge.json has the port and the version, and no token", () => {
	expect(JSON.parse(readFileSync(join(root, ".bridge.json"), "utf-8"))).toEqual({
		port: 7474,
		version: BRIDGE_VERSION,
	});
});

test("without a token file, or with an empty one, nobody is let in", async () => {
	const refused = { status: 403, error: expect.stringContaining("no .bridge-token") };
	expect(await send("")).toEqual(refused);
	expect(await send("t")).toEqual(refused);
	writeFileSync(tokenPath, "");
	expect(await send("")).toEqual(refused);
});

test("the token file is read for every request", async () => {
	const [one, two] = ["1".repeat(64), "2".repeat(64)];
	writeFileSync(tokenPath, one);
	expect(await send(one)).toEqual({ status: 200, error: "unknown command: nope" });
	expect(await send(two)).toEqual({ status: 403, error: "bad token" });
	writeFileSync(tokenPath, two);
	expect((await send(one)).status).toBe(403);
	expect((await send(two)).status).toBe(200);
});
