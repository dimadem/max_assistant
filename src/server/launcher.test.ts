/** code/mcp-server.sh, which finds a Node for the server: with a fake `node` on PATH, and one in place of Max's. */

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { maxFolders } from "./max-paths.ts";
import { packageRoot } from "./package-root.ts";

const MAX_NODE = join(maxFolders("darwin", "").resources, "packages/Node for Max/source/bin/osx/node/node");
const LAUNCHER = readFileSync(join(packageRoot(import.meta.dir), "code", "mcp-server.sh"), "utf-8");

const root = mkdtempSync(join(realpathSync(tmpdir()), "launcher-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A `node` of this version: runs the check with it, and tells what else it was started with, and its stdin. */
function fakeNode(folder: string, version: string): void {
	mkdirSync(folder, { recursive: true });
	const check = `const node = process.argv[1]; new Function("process", process.argv[2])({ versions: { node }, exit: process.exit })`;
	const script = `#!/bin/sh
if [ "$1" = -e ]; then cat; echo noise; exec "${process.execPath}" -e '${check}' "${version}" "$2"; fi
echo "${folder}|$1|$2|$(cat)"
`;
	writeFileSync(join(folder, "node"), script, { mode: 0o755 });
}

/** Starts the launcher as a client does, with these versions of Node on PATH and in Max (`null`: none). */
function launch(onPath: string | null, inMax: string | null) {
	const dir = mkdtempSync(join(root, "with space "));
	const [path, max] = [join(dir, "bin"), join(dir, "Node for Max")];
	if (onPath !== null) fakeNode(path, onPath);
	if (inMax !== null) fakeNode(max, inMax);
	const launcher = join(dir, "mcp-server.sh");
	writeFileSync(launcher, LAUNCHER.replace(MAX_NODE, join(max, "node")));
	const { stdout, stderr, exitCode } = Bun.spawnSync(["/bin/sh", launcher, "an argument"], {
		env: { PATH: `${path}:/usr/bin:/bin` },
		stdin: Buffer.from("request"),
	});
	const started = (folder: string) => `${folder}|${join(dir, "mcp-server.js")}|an argument|request\n`;
	return { stdout: stdout.toString(), stderr: stderr.toString(), exitCode, path: started(path), max: started(max) };
}

test("it names the Node inside Max", () => {
	expect(LAUNCHER.split(MAX_NODE)).toHaveLength(2);
});

test("the node on PATH, when it is 22.13 or later; the server gets all of stdin", () => {
	for (const version of ["22.13.0", "22.18.0", "24.0.0", "100.1.0"]) {
		const { stdout, stderr, exitCode, path } = launch(version, "22.18.0");
		expect({ stdout, stderr, exitCode }).toEqual({ stdout: path, stderr: "", exitCode: 0 });
	}
});

test("the node inside Max, when there is none on PATH or an older one", () => {
	for (const version of [null, "22.12.0", "20.19.5", "9.99.0"]) {
		const { stdout, stderr, exitCode, max } = launch(version, "22.18.0");
		expect({ stdout, stderr, exitCode }).toEqual({ stdout: max, stderr: "", exitCode: 0 });
	}
});

test("neither: an error on stderr, nothing on stdout", () => {
	for (const [onPath, inMax] of [
		[null, null],
		["20.0.0", null],
		[null, "20.0.0"],
	] as const) {
		const { stdout, stderr, exitCode } = launch(onPath, inMax);
		expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 1 });
		expect(stderr).toContain("needs Node.js 22.13 or later");
	}
});
