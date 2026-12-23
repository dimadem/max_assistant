import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ScriptBox } from "../shared/bridge-contract.ts";
import {
	findProject,
	isInMaxApp,
	locateScripts,
	maxPath,
	modifiedAt,
	posixPath,
	projectContents,
	sameFile,
} from "./project-files.ts";

const root = mkdtempSync(join(realpathSync(tmpdir()), "project-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

// Writes a file under the temp directory; answers with its path.
function file(name: string, text: string): string {
	const path = join(root, name);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
	return path;
}

// As in /Volumes: the boot volume is a link to "/", another disk a folder.
const volumes = join(root, "Volumes");
mkdirSync(join(volumes, "Disk"), { recursive: true });
symlinkSync("/", join(volumes, "Macintosh HD"));

describe("Max paths", () => {
	test("the boot volume is /, another one is under /Volumes", () => {
		expect(posixPath("Macintosh HD:/Users/me/a b.maxpat", volumes)).toBe("/Users/me/a b.maxpat");
		expect(posixPath("Disk:/a.maxpat", volumes)).toBe(join(volumes, "Disk/a.maxpat"));
	});
	test("without a volume a path stays as it is", () => {
		expect(posixPath("/Users/me/a:b.maxpat", volumes)).toBe("/Users/me/a:b.maxpat");
		expect(posixPath("dmx.js", volumes)).toBe("dmx.js");
	});
	test("maxPath is the way back", () => {
		for (const path of ["Macintosh HD:/Users/me/a.maxpat", "Disk:/sub/a.maxpat"])
			expect(maxPath(posixPath(path, volumes), volumes)).toBe(path);
		expect(maxPath("/Users/me/a.maxpat", join(root, "no volumes"))).toBe("/Users/me/a.maxpat");
	});
});

test("sameFile sees through links, and is false for files that are not there", () => {
	const path = file("links/a.maxpat", "{}");
	symlinkSync(path, join(root, "links/b.maxpat"));
	expect(sameFile(path, join(root, "links/b.maxpat"))).toBe(true);
	expect(sameFile(path, file("links/c.maxpat", "{}"))).toBe(false);
	expect(sameFile(join(root, "gone"), join(root, "gone"))).toBe(false);
	expect(modifiedAt(join(root, "gone"))).toBeNull();
});

test("isInMaxApp", () => {
	expect(isInMaxApp("/Applications/Max.app/Contents/Resources/C74/jsui/jsui_default.js")).toBe(true);
	expect(isInMaxApp("/Users/me/Max.app.js")).toBe(false);
});

const maxproj = file(
	"show/Show.maxproj",
	JSON.stringify({
		contents: {
			patchers: { "main.maxpat": { kind: "patcher", singleton: { projectrelativepath: "./patchers" } } },
			code: {
				"boot.mjs": { kind: "javascript", singleton: { projectrelativepath: "./code/node" } },
				"plain.js": { kind: "javascript", local: 1 },
			},
		},
	}),
);
const main = file("show/patchers/main.maxpat", "{}");
const module = file("show/patchers/modules/voice.maxpat", "{}");

describe("the project", () => {
	test("is the .maxproj in the nearest folder up", () => {
		expect(findProject(module)).toBe(maxproj);
		const inner = file("show/patchers/inner/Inner.maxproj", "{}");
		expect(findProject(file("show/patchers/inner/a/b.maxpat", "{}"))).toBe(inner);
		expect(findProject(file("loose/a.maxpat", "{}"))).toBeNull();
	});
	test("lists its files; one without a path is in the folder of its group", () => {
		expect(projectContents(maxproj)).toEqual([
			{ name: "main.maxpat", path: main },
			{ name: "boot.mjs", path: join(root, "show/code/node/boot.mjs") },
			{ name: "plain.js", path: join(root, "show/code/plain.js") },
		]);
	});
	test("lists nothing when it is empty or broken", () => {
		expect(projectContents(file("empty.maxproj", "{}"))).toEqual([]);
		expect(projectContents(file("broken.maxproj", "{"))).toEqual([]);
	});
});

describe("locateScripts", () => {
	const inMax = (path: string) => `Macintosh HD:${path}`;
	const locate = (script: Partial<ScriptBox>, patch: string | null) => {
		const box: ScriptBox = { object: "js", file: "", found: null, running: null, patcher: patch, ...script };
		const files = { patch: { title: "main", path: patch, unsaved: false }, patchers: [], scripts: [box] };
		return locateScripts(files, volumes).scripts[0]?.path;
	};

	test("looks beside the patch, then beside the patcher the box is in, then in the project, then takes the bridge's find", () => {
		const elsewhere = file("search/four.js", "");
		const [beside, inModule, inProject] = [
			file("show/patchers/one.js", ""),
			file("show/patchers/modules/two.js", ""),
			file("show/code/node/boot.mjs", ""),
		];
		const script = (name: string) => ({ file: name, patcher: inMax(module), found: inMax(elsewhere) });
		expect(locate(script("one.js"), inMax(main))).toBe(beside);
		expect(locate(script("two.js"), inMax(main))).toBe(inModule);
		expect(locate(script("boot.mjs"), inMax(main))).toBe(inProject);
		expect(locate(script("four.js"), inMax(main))).toBe(elsewhere);
		file("show/patchers/modules/one.js", "");
		expect(locate(script("one.js"), inMax(main))).toBe(beside);
	});

	test("takes an absolute path in either form, and a path relative to the patch", () => {
		const path = file("show/patchers/lib/a.js", "");
		expect(locate({ file: path }, null)).toBe(path);
		expect(locate({ file: inMax(path) }, null)).toBe(path);
		expect(locate({ file: "lib/a.js" }, inMax(main))).toBe(path);
	});

	test("js and its kind may leave out .js, node.script may not", () => {
		const path = file("show/patchers/short.js", "");
		for (const object of ["js", "v8", "jsui", "v8ui"])
			expect(locate({ object, file: "short" }, inMax(main))).toBe(path);
		expect(locate({ object: "node.script", file: "short" }, inMax(main))).toBeNull();
	});

	test("gives null for a file that is nowhere, a folder of that name included", () => {
		mkdirSync(join(root, "show/patchers/folder.js"));
		expect(locate({ file: "folder.js" }, inMax(main))).toBeNull();
		expect(locate({ file: "gone.js", found: inMax(join(root, "gone.js")) }, inMax(main))).toBeNull();
		expect(locate({ file: "gone.js" }, null)).toBeNull();
	});

	test("names the project of the patch", () => {
		const files = (path: string | null) => ({ patch: { title: "", path, unsaved: false }, patchers: [], scripts: [] });
		expect(locateScripts(files(inMax(main)), volumes).project).toBe(maxproj);
		expect(locateScripts(files(null), volumes).project).toBeNull();
	});
});
