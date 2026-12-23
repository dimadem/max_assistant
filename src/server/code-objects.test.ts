/**
 * Which boxes may be created: the objects that run code, the scripts the user
 * may allow, with real files in a temp directory, and the switch.
 */

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { BridgeReply } from "../shared/bridge-contract.ts";
import { refusal, refusals } from "./code-objects.ts";
import { fakeBridge } from "./fake-bridge.ts";
import { VOLUMES } from "./project-files.ts";
import { toBoxSpec } from "./tools/editing.ts";

describe("without the user's switch", () => {
	const refused = (text: string) => refusal(toBoxSpec(text, null), null, VOLUMES);

	test("refuses every object that runs code, with or without arguments", () => {
		for (const text of [
			"js",
			"jsui",
			"v8 evil.js",
			"v8ui",
			"v8.codebox",
			"jstrigger (post(1))",
			"node.script evil.js @autostart 1",
			"node.codebox",
			"mxj net.Evil",
			"mxj~ Evil",
			"jit.gl.lua",
			'newobj @text "js evil.js"',
			'newex @text "js evil.js"',
			'NEWEX @text "js evil.js"',
		]) {
			expect(refused(text)).toContain("add this object to the patch by hand");
		}
	});

	test("names the refused class and ignores letter case", () => {
		expect(refused("  JS evil.js")).toStartWith('"js" runs code inside Max');
		expect(refused("jſ evil.js")).toStartWith('"js" runs code inside Max');
		expect(refused("node.ſcript evil.js")).toStartWith('"node.script" runs code inside Max');
	});

	test("sees the class through quotes, escapes, punctuation and control characters", () => {
		for (const text of [
			'"js" evil.js',
			'"node.script evil.js"',
			"node\\.script evil.js",
			"\\js evil.js",
			"js\\ evil.js",
			'no"de.scr"ipt evil.js',
			'"v8"evil.js',
			'" js" evil.js',
			'"" js evil.js',
			"js, evil.js",
			"v8;x",
			"mxj\0x",
		])
			expect(refused(text)).toContain("runs code inside Max");
	});

	test("refuses a drawing script in any box, however the attribute is written", () => {
		for (const text of [
			"button @jspainterfile evil.js",
			"dial @size 40 @JSPainterFile evil.js",
			'toggle "@jspainterfile" evil.js',
			'toggle @js"painter"file evil.js',
			"toggle \\@jspainter\\file evil.js",
			"p sub\t@jspainterfile evil.js",
			"message @jspainterfile evil.js",
		])
			expect(refusal(toBoxSpec(text, "object"), null, VOLUMES)).toContain("@jspainterfile runs a JavaScript file");
		expect(refused("comment @jspainterfile evil.js")).toBeNull();
		expect(refused("print jspainterfile")).toBeNull();
	});

	test("lets ordinary objects through, also ones that merely start alike", () => {
		for (const text of [
			"cycle~ 440",
			"jit.gl.gridshape",
			"v8x",
			"node.scriptx",
			"route js v8",
			'print "js x"',
			"newobject",
			"newexx",
		]) {
			expect(refused(text)).toBeNull();
		}
	});

	test("message and comment boxes are text, not objects", () => {
		expect(refusal(toBoxSpec("v8 evil.js", "message"), null, VOLUMES)).toBeNull();
		expect(refusal(toBoxSpec("js", "comment"), null, VOLUMES)).toBeNull();
		expect(refused("message js")).toBeNull();
	});
});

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

const filesOf = (path: string | null): BridgeReply<"get_files"> => ({
	ok: true,
	patch: { title: "", path, unsaved: false },
	patchers: [],
	scripts: [],
});
const check = (text: string, patch: string | null) => refusal(toBoxSpec(text, null), filesOf(patch), volumes);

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

describe("refusals: MAX_ALLOW_SCRIPTS", () => {
	const set = process.env["MAX_ALLOW_SCRIPTS"] ?? "";
	afterEach(() => {
		process.env["MAX_ALLOW_SCRIPTS"] = set;
	});
	/** Why each box is refused, and the commands the bridge got. */
	async function ask(texts: string[], allow: string, files = filesOf(main)) {
		process.env["MAX_ALLOW_SCRIPTS"] = allow;
		const bridge = fakeBridge({ get_files: () => files });
		const errors = await refusals(
			bridge,
			texts.map((text) => toBoxSpec(text, null)),
		);
		return { errors, asked: bridge.types() };
	}

	test("1 or true: asks for the files once, and only when a box depends on them", async () => {
		for (const on of ["1", "true"])
			expect(await ask(["v8 dmx.js", "*~ 0.5", "V8 none.js", "message v8 none.js"], on)).toEqual({
				errors: [null, null, expect.stringContaining("Max would not find none.js"), null],
				asked: ["get_files"],
			});
		expect(await ask(["cycle~", "js dmx.js", "message v8 dmx.js"], "1")).toEqual({
			errors: [null, expect.stringContaining("by hand"), null],
			asked: [],
		});
	});

	test("anything else is off: every script is refused, and nothing is asked", async () => {
		const byHand = expect.stringMatching(/by hand.*MAX_ALLOW_SCRIPTS=1/);
		for (const off of ["", "0", "false"])
			expect(await ask(["v8 dmx.js", "node.script boot.mjs"], off)).toEqual({ errors: [byHand, byHand], asked: [] });
	});

	test("a class written in Max's own way is still a script box", async () => {
		for (const error of (await ask(['"v8" dmx.js', "v\\8 dmx.js", '"v8"dmx.js'], "1")).errors)
			expect(error).toStartWith("Quotes, backslashes");
	});

	test("the switch opens no other object that runs code", async () => {
		const others = ["js", "jsui", "v8ui", "v8.codebox", "jstrigger", "node.codebox", "mxj", "mxj~", "jit.gl.lua"];
		const boxes = others.map((name) => `${name} dmx.js`);
		for (const error of (await ask([...boxes, "v8 dmx.js"], "1")).errors.slice(0, -1))
			expect(error).toEndWith("by hand.");
	});

	test("passes on why the bridge has no files", async () => {
		expect((await ask(["v8 dmx.js"], "1", { ok: false, error: "no patch" })).errors).toEqual(["no patch"]);
	});
});
