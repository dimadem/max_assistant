/** install_bridge on temporary folders: never the home folder of whoever runs the tests. */

import { afterAll, expect, test } from "bun:test";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { copyFiles, packageFiles } from "../package-files.ts";
import { packageRoot } from "../package-root.ts";
import { answered, failure } from "../test-client.ts";
import { installBridge } from "./install.ts";

const root = mkdtempSync(join(realpathSync(tmpdir()), "install-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const REPO = packageRoot(import.meta.dir);
const FILES = packageFiles(REPO).sort();
const MANIFEST = "package-info.json";
const BRIDGE = "javascript/max_assistant.bridge.js";
const PATCHER = "patchers/max_assistant.bridge.maxpat";

function write(folder: string, file: string, text: string): void {
	mkdirSync(dirname(join(folder, file)), { recursive: true });
	writeFileSync(join(folder, file), text);
}
const read = (folder: string, file: string) => readFileSync(join(folder, file), "utf-8");

/** A whole package of this version; the text of every other file says the version, too. */
function writePackage(folder: string, version: string): void {
	for (const file of FILES) write(folder, file, `${file} ${version}`);
	write(folder, MANIFEST, JSON.stringify({ name: "max_assistant", version }));
}

const snapshot = (folder: string) =>
	readdirSync(folder, { recursive: true, encoding: "utf-8" })
		.sort()
		.map((name) => {
			const stat = lstatSync(join(folder, name));
			return [name, stat.isFile() ? read(folder, name) : "", stat.mtimeMs];
		});

/** A server of version 0.10.0, and a Max with this version of the package (`null`: none). */
function setUp(installed: string | null) {
	const home = mkdtempSync(join(root, "home-"));
	const bundled = join(home, "plugin");
	const maxUser = join(home, "Max 9");
	const path = join(maxUser, "Packages", "max_assistant");
	writePackage(bundled, "0.10.0");
	mkdirSync(maxUser);
	if (installed !== null) writePackage(path, installed);
	const places = { bundled, maxUser };
	/** The error of a call that has to leave everything as it is. */
	const refusal = () => {
		const before = snapshot(home);
		const error = failure(installBridge(places));
		expect(snapshot(home)).toEqual(before);
		return error;
	};
	return { bundled, maxUser, path, places, refusal };
}

test("the first install: the whole package, and nothing else in the Max folder", () => {
	const { bundled, maxUser, path, places } = setUp(null);
	write(bundled, "src/a.ts", "not shipped");
	write(bundled, "extras/.DS_Store", "not shipped");
	expect(answered(installBridge(places))).toEqual({
		result: "installed",
		from: null,
		version: "0.10.0",
		path,
		next: expect.stringMatching(/restart Max.*open Extras > Max Assistant Bridge/),
	});
	expect(packageFiles(path).sort()).toEqual(FILES);
	for (const file of FILES) expect(read(path, file)).toBe(read(bundled, file));
	expect(readdirSync(path)).not.toContain("src");
	expect(existsSync(join(path, "extras/.DS_Store"))).toBe(false);
	expect(readdirSync(maxUser)).toEqual(["Packages"]);
	expect(readdirSync(join(maxUser, "Packages"))).toEqual(["max_assistant"]);
});

test("an update replaces our files, the bridge script last, and keeps all others", () => {
	const { bundled, maxUser, path, places } = setUp("0.9.0");
	const foreign = {
		".bridge.json": "null",
		".bridge-token": "secret",
		"notes.txt": "mine",
		"extras/mine.maxpat": "{}",
	};
	for (const [file, text] of Object.entries(foreign)) write(path, file, text);
	expect(answered(installBridge(places))).toEqual({
		result: "updated",
		from: "0.9.0",
		version: "0.10.0",
		path,
		next: expect.stringMatching(/close Extras > Max Assistant Bridge.*open it again/),
	});
	for (const file of FILES) expect(read(path, file)).toBe(read(bundled, file));
	for (const [file, text] of Object.entries(foreign)) expect(read(path, file)).toBe(text);
	expect(readdirSync(maxUser)).toEqual(["Packages"]);
	// A rename sets the ctime.
	const renamed = (file: string) => statSync(join(path, file), { bigint: true }).ctimeNs;
	const inOrder = FILES.toSorted((a, b) => (renamed(a) < renamed(b) ? -1 : 1));
	expect(inOrder.slice(-2)).toEqual([MANIFEST, BRIDGE]);
});

test("the same version with other files is repaired, and files that are the same are left alone", () => {
	const { path, places } = setUp("0.10.0");
	write(path, PATCHER, "broken");
	rmSync(join(path, "LICENSE"));
	const { ino } = statSync(join(path, BRIDGE));
	expect(answered(installBridge(places))).toMatchObject({ result: "updated", from: "0.10.0", version: "0.10.0" });
	expect(read(path, PATCHER)).toBe(`${PATCHER} 0.10.0`);
	expect(existsSync(join(path, "LICENSE"))).toBe(true);
	expect(statSync(join(path, BRIDGE)).ino).toBe(ino);
});

test("nothing is copied when the package is there already, or the server runs from it", () => {
	const { path, places } = setUp("0.10.0");
	const before = snapshot(path);
	const current = { result: "current", from: "0.10.0", version: "0.10.0", path };
	for (const bundled of [places.bundled, path])
		expect(answered(installBridge({ ...places, bundled }))).toMatchObject({
			...current,
			next: expect.stringContaining("Nothing had to be copied"),
		});
	expect(snapshot(path)).toEqual(before);
});

test("a failure halfway puts back what was there", () => {
	const { maxUser, path, places } = setUp("0.9.0");
	rmSync(join(path, "LICENSE")); // new in the update
	rmSync(join(path, BRIDGE));
	mkdirSync(join(path, BRIDGE)); // the last file cannot be renamed over a folder
	expect(failure(installBridge(places))).toContain("The package that was there is as before");
	expect(JSON.parse(read(path, MANIFEST)).version).toBe("0.9.0");
	expect(read(path, PATCHER)).toBe(`${PATCHER} 0.9.0`);
	expect(existsSync(join(path, "LICENSE"))).toBe(false);
	expect(readdirSync(maxUser)).toEqual(["Packages"]);
});

test("a first install that fails leaves no package", () => {
	const { maxUser, places } = setUp(null);
	writeFileSync(join(maxUser, "Packages"), "not a folder");
	expect(failure(installBridge(places))).toContain("The Max package was not installed");
	expect(readdirSync(maxUser)).toEqual(["Packages"]);
});

test("refused: the destination is a link, or a git repository", () => {
	const linked = setUp(null);
	const clone = join(linked.maxUser, "clone");
	writePackage(clone, "0.9.0");
	mkdirSync(dirname(linked.path));
	symlinkSync(clone, linked.path);
	expect(linked.refusal()).toContain(`is a link to ${clone}`);
	rmSync(clone, { recursive: true });
	expect(linked.refusal()).toContain(`is a link to ${clone}`);

	const cloned = setUp("0.9.0");
	mkdirSync(join(cloned.path, ".git"));
	expect(cloned.refusal()).toContain("is a git repository");
});

test("refused: the folder that is there is not Max Assistant", () => {
	const { path, refusal } = setUp(null);
	write(path, "patchers/mine.maxpat", "{}");
	expect(refusal()).toContain("package-info.json is missing or not that of Max Assistant");
	for (const text of ["{", "null", '{"name":"other","version":"0.1.0"}', '{"name":"max_assistant"}']) {
		write(path, MANIFEST, text);
		expect(refusal()).toContain("missing or not that of Max Assistant");
	}
});

test("refused: the installed package is newer, and it is the server that has to be updated", () => {
	for (const version of ["0.10.1", "0.11.0", "1.0.0"])
		expect(setUp(version).refusal()).toMatch(
			/is newer than this MCP server \(version 0\.10\.0\)\. Update the MCP server/,
		);
});

test("refused: the package is not beside the server, or not all of it", () => {
	const { bundled, places, refusal } = setUp("0.9.0");
	rmSync(join(bundled, "extras"), { recursive: true });
	expect(refusal()).toContain(`is not complete in ${bundled}`);
	expect(failure(installBridge({ ...places, bundled: join(root, "gone") }))).toContain("is not complete in");
});

test("refused: Max 9 was never started", () => {
	const { maxUser, refusal } = setUp(null);
	rmSync(maxUser, { recursive: true });
	expect(refusal()).toContain("ask the user to start Max once");
});

test("the package of this repository can be installed", () => {
	const { maxUser, path } = setUp(null);
	expect(answered(installBridge({ bundled: REPO, maxUser }))).toMatchObject({ result: "installed" });
	copyFiles(FILES, REPO, join(root, "copy"));
	expect(packageFiles(path)).toEqual(packageFiles(join(root, "copy")));
	expect(FILES).toContain("code/mcp-server.sh");
});
