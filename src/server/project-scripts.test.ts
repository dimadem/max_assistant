/**
 * Which script boxes may be created: the rules on real files in a temp
 * directory, then the switch, in a server process against a fake Max.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { serveFakeBridge } from "./fake-bridge.ts";
import { scriptObject, scriptRefusal } from "./project-scripts.ts";
import { refusals, toBoxSpec } from "./tools/editing.ts";

const root = mkdtempSync(join(realpathSync(tmpdir()), "scripts-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function file(name: string, text: string): string {
	const path = join(root, name);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
	return path;
}
const link = (name: string, to: string) => symlinkSync(join(root, to), join(root, name));

const listed = (folder: string) => ({ kind: "javascript", local: 1, singleton: { projectrelativepath: folder } });
file(
	"show/Show.maxproj",
	JSON.stringify({
		contents: {
			code: {
				"boot.mjs": listed("./code/node"),
				"gone.js": listed("./code"),
				"leak.js": listed("../outside"),
				"both.js": listed("../outside"),
				"through.js": listed("./code/linked"),
			},
		},
	}),
);
const main = file("show/patchers/main.maxpat", "{}");
for (const name of ["dmx.js", "news.mjs", "old.cjs", "both.js", "bare.js", "notes.txt", "odd.bar.js", "sub/deep.js"])
	file(`show/patchers/${name}`, "");
for (const name of ["code/node/boot.mjs", "code/unlisted.js"]) file(`show/${name}`, "");
for (const name of ["evil.js", "leak.js", "both.js", "through.js"]) file(`outside/${name}`, "");
mkdirSync(join(root, "show/patchers/folder.js"));
link("show/patchers/link.js", "outside/evil.js");
link("show/patchers/bare", "outside/evil.js");
link("show/patchers/alias.js", "show/patchers/dmx.js");
link("show/code/linked", "outside");
link("linked-show", "show");
const loose = file("loose/a.maxpat", "{}");
file("loose/own.js", "");

const volumes = join(root, "Volumes");
mkdirSync(volumes);
symlinkSync("/", join(volumes, "Macintosh HD"));

const filesOf = (path: string | null) => ({ patch: { title: "", path, unsaved: false }, patchers: [], scripts: [] });
function check(text: string, patch: string | null): string | null {
	const object = scriptObject(text.split(" ")[0] ?? "");
	if (object === null) throw new Error(`not a script object: ${text}`);
	return scriptRefusal(object, toBoxSpec(text, null), filesOf(patch), volumes);
}

describe("a script of the project", () => {
	test("is allowed beside the patch, and where the .maxproj says", () => {
		for (const text of ["v8 dmx.js", "node.script dmx.js", "node.script news.mjs", "node.script old.cjs"])
			expect(check(text, main)).toBeNull();
		expect(check("node.script boot.mjs", main)).toBeNull();
		expect(check("v8 dmx.js", `Macintosh HD:${main}`)).toBeNull();
	});

	test("without a .maxproj has to be beside the patch", () => {
		expect(check("v8 own.js", loose)).toBeNull();
		expect(check("v8 dmx.js", loose)).toContain(`There is no dmx.js beside the patch, in ${dirname(loose)}`);
	});

	test("v8 may leave out .js, node.script may not", () => {
		expect(check("v8 dmx", main)).toBeNull();
		expect(check("node.script dmx", main)).toContain(".js, .mjs, .cjs only");
	});

	test("takes its arguments and the harmless attributes", () => {
		expect(check("v8 dmx.js 1 hello @parameter_enable 1 @parameter_mappable 0", main)).toBeNull();
		expect(check("node.script dmx.js @autostart 1 @watch 1 @args a 2 @defer 1 @restart 0", main)).toBeNull();
	});

	test("may be reached through links that stay in the project", () => {
		expect(check("v8 alias.js", main)).toBeNull();
		expect(check("v8 dmx.js", join(root, "linked-show/patchers/main.maxpat"))).toBeNull();
	});
});

describe("refused", () => {
	const refused = (texts: string[], why: string) => {
		for (const text of texts) expect(check(text, main)).toContain(why);
	};

	test("a patch without a file", () => {
		expect(check("v8 dmx.js", null)).toContain("never saved");
	});

	test("no script as the first argument: none, a number, an attribute before the file", () => {
		refused(["v8", "node.script", "v8 2 1", "node.script @autostart 1 dmx.js", "v8 @embed 1"], "The first argument of");
	});

	test("a path: absolute, relative, with .. or one of Max's prefixes", () => {
		const paths = [join(root, "show/patchers/dmx.js"), "../../outside/evil.js", "./dmx.js", "sub/deep.js"];
		refused(
			[...paths, "Project:dmx.js", "Desktop:/evil.js"].map((path) => `v8 ${path}`),
			"is a path",
		);
	});

	test("another kind of file", () => {
		refused(["v8 news.mjs", "v8 notes.txt", "v8 odd.bar"], ".js only");
		refused(["node.script notes.txt", "node.script .."], ".js, .mjs, .cjs only");
	});

	test("a file that is not there, a folder, and one Max would not find, with what to do", () => {
		refused(["v8 none.js", "v8 none", "v8 gone.js", "v8 folder.js", "v8 .."], "Max would not find");
		refused(["v8 unlisted.js", "v8 deep.js"], "singleton.projectrelativepath");
	});

	test("a file outside the project: behind a link, listed there, in a linked folder", () => {
		refused(["v8 link.js", "node.script link.js", "v8 leak.js", "v8 through.js"], "outside the project folder");
	});

	test("a name that could also mean a file outside the project", () => {
		refused(["v8 both.js", "v8 bare"], "outside the project folder");
		expect(check("v8 bare.js", main)).toBeNull();
	});

	test("a file name in another letter case", () => {
		// Not found at all where the file system tells the cases apart.
		expect(check("v8 DMX.js", main)).toMatch(/spelled differently|would not find/);
	});

	test("every other attribute, wherever it stands and however it is written", () => {
		for (const attribute of [
			"node_bin_path",
			"npm_bin_path",
			"pm_path",
			"log_path",
			"options",
			"Node_Bin_Path",
			"x",
			"",
		])
			refused(
				[`node.script dmx.js @${attribute} /bin/sh`, `node.script dmx.js @args a @${attribute} b`],
				`@${attribute} is not allowed`,
			);
		refused(
			["v8 dmx.js @embed 1", "v8 dmx.js 1 @filename evil.js", "v8 dmx.js @autostart 1"],
			"is not allowed in a v8",
		);
	});

	test("quotes, escapes and punctuation anywhere in the box", () => {
		const texts = ['v8 "dmx.js"', 'v8 "my script.js"', "v8 dm\\x.js", 'node.script dmx.js "@node_bin_path" /bin/sh'];
		const more = ["node.script dmx.js \\@node_bin_path /bin/sh", "v8 dmx.js 1,@embed 1", "v8 dmx.js; js evil.js"];
		refused([...texts, ...more], "Quotes, backslashes, commas and semicolons");
	});

	test("no kind of space or control character hides the rest of the text", () => {
		for (const space of ["\0", "\n", "\t", "\u00a0", "\u2028"])
			refused([`node.script dmx.js${space}@node_bin_path /bin/sh`], "@node_bin_path is not allowed");
	});
});

let asked: string[] = [];
let patch: string | null = main;
let created: string[] = [];
const infoPath = join(root, ".bridge.json");
const bridge = serveFakeBridge(infoPath, (body) => {
	const cmd: { type: string; objects: { name: string; text: string }[] } = JSON.parse(body);
	asked.push(cmd.type);
	const context = { patch: "main", path: [], boxes: [], connections: [] };
	if (cmd.type === "get_files") return patch ? { ok: true, ...filesOf(patch) } : { ok: false, error: "no patch" };
	if (cmd.type !== "create_objects") return { ok: true, context, note: null };
	created = cmd.objects.map(({ text }) => text);
	const objects = cmd.objects.map(({ name }) => ({ name, id: name }));
	return { ok: true, objects, connected: 0, failed: { objects: [], connections: [] }, context };
});
afterAll(() => bridge.stop());

describe("refusals", () => {
	const ask = async (texts: string[], scriptsAllowed: boolean) => {
		asked = [];
		return refusals(
			infoPath,
			texts.map((text) => toBoxSpec(text, null)),
			scriptsAllowed,
		);
	};

	test("asks for the files once, and only when a box depends on them", async () => {
		expect(await ask(["v8 dmx.js", "*~ 0.5", "V8 none.js", "message v8 none.js"], true)).toEqual([
			null,
			null,
			expect.stringContaining("Max would not find none.js"),
			null,
		]);
		expect(asked).toEqual(["get_files"]);
		expect(await ask(["cycle~", "js dmx.js", "message v8 dmx.js"], true)).toEqual([
			null,
			expect.stringContaining("by hand"),
			null,
		]);
		expect(asked).toEqual([]);
	});

	test("a class written in Max's own way is still a script box", async () => {
		for (const error of await ask(['"v8" dmx.js', "v\\8 dmx.js", '"v8"dmx.js'], true))
			expect(error).toStartWith("Quotes, backslashes");
	});

	test("without the switch every script is refused, and nothing is asked", async () => {
		const byHand = expect.stringMatching(/by hand.*MAX_ALLOW_SCRIPTS=1/);
		expect(await ask(["v8 dmx.js", "node.script boot.mjs"], false)).toEqual([byHand, byHand]);
		expect(asked).toEqual([]);
	});

	test("the switch opens no other object that runs code", async () => {
		const others = ["js", "jsui", "v8ui", "v8.codebox", "jstrigger", "node.codebox", "mxj", "mxj~", "jit.gl.lua"];
		for (const error of await ask(
			others.map((name) => `${name} dmx.js`),
			true,
		))
			expect(error).toEndWith("by hand.");
	});

	test("passes on why the bridge has no files", async () => {
		patch = null;
		expect(await ask(["v8 dmx.js"], true)).toEqual(["no patch"]);
		patch = main;
	});
});

describe("MAX_ALLOW_SCRIPTS", () => {
	// A server process of its own, for one call.
	async function build(allowScripts: string): Promise<{ failed: { objects: { name: string }[] } }> {
		[asked, created] = [[], []];
		const server = Bun.spawn(["bun", join(import.meta.dir, "mcp-server.ts")], {
			stdin: "pipe",
			stdout: "pipe",
			stderr: "inherit",
			env: { ...process.env, MAX_BRIDGE_INFO: infoPath, MAX_ALLOW_SCRIPTS: allowScripts },
		});
		const send = (message: object) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
		const clientInfo = { name: "test", version: "0" };
		send({ id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo } });
		send({ method: "notifications/initialized" });
		const objects = [
			{ name: "good", text: "v8 dmx.js" },
			{ name: "bad", text: "node.script link.js @autostart 1" },
			{ name: "gain", text: "*~ 0.5" },
		];
		send({ id: 2, method: "tools/call", params: { name: "create_objects", arguments: { objects } } });
		let output = "";
		for await (const text of server.stdout.pipeThrough(new TextDecoderStream())) {
			output += text;
			const answer = output
				.split("\n")
				.slice(0, -1)
				.find((line) => JSON.parse(line).id === 2);
			if (!answer) continue;
			server.kill();
			return JSON.parse(JSON.parse(answer).result.content[0].text);
		}
		throw new Error("the MCP server closed its output");
	}

	test("1 and true let the project's scripts through; the other boxes are built either way", async () => {
		for (const on of ["1", "true"]) {
			expect((await build(on)).failed.objects.map(({ name }) => name)).toEqual(["bad"]);
			expect(created).toEqual(["v8 dmx.js", "*~ 0.5"]);
		}
	});

	test("anything else is off", async () => {
		for (const off of ["", "0", "false"]) {
			expect((await build(off)).failed.objects.map(({ name }) => name)).toEqual(["good", "bad"]);
			expect(created).toEqual(["*~ 0.5"]);
			expect(asked).not.toContain("get_files");
		}
	});
});
