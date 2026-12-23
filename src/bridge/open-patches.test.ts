import { expect, test } from "bun:test";
import { samePatch, withSeen } from "./open-patches.ts";

const patch = (title: string, path: string, read: number) => ({ title, path, read });

test("a patch with a file goes by the file, whatever its title", () => {
	expect(samePatch(patch("main", "HD:/a/main.maxpat", 1), patch("main", "HD:/b/main.maxpat", 1))).toBe(false);
	expect(samePatch(patch("main", "HD:/a/main.maxpat", 1), patch("Main patch", "HD:/a/main.maxpat", 2))).toBe(true);
});

test("a patch without a file goes by its title", () => {
	expect(samePatch(patch("Untitled", "", 1), patch("Untitled", "", 2))).toBe(true);
	expect(samePatch(patch("Untitled", "", 1), patch("assistant work", "", 1))).toBe(false);
	expect(samePatch(patch("main", "", 1), patch("main", "HD:/a/main.maxpat", 1))).toBe(false);
});

test("a partial reading adds the new windows and keeps the known ones it did not see", () => {
	const front = patch("front", "HD:/front.maxpat", 1);
	const back = patch("back", "HD:/back.maxpat", 1);
	const opened = patch("opened", "HD:/opened.maxpat", 2);
	const backAgain = patch("back", "HD:/back.maxpat", 2);
	expect(withSeen([front, back], [opened, backAgain])).toEqual([front, opened, backAgain]);
	expect(withSeen([front, back], [])).toEqual([front, back]);
});

test("two unsaved patches of the same title stay two when one of them is seen", () => {
	const known = [patch("Untitled", "", 1), patch("Untitled", "", 1)];
	expect(withSeen(known, [patch("Untitled", "", 2)]).map((p) => p.read)).toEqual([1, 2]);
});
