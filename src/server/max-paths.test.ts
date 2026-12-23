import { describe, expect, test } from "bun:test";
import { fromMaxPath, isInApp, maxFolders, toMaxPath } from "./max-paths.ts";

const volumes = "/no volumes";

describe("maxFolders", () => {
	test("macOS", () => {
		expect(maxFolders("darwin", "/Users/me")).toEqual({
			resources: "/Applications/Max.app/Contents/Resources/C74",
			user: "/Users/me/Documents/Max 9",
			shared: "/Users/Shared/Max 9",
		});
	});
	test("Windows: the drive is that of the home folder", () => {
		expect(maxFolders("win32", "D:\\Users\\me")).toEqual({
			resources: "D:\\Program Files\\Cycling '74\\Max 9\\resources",
			user: "D:\\Users\\me\\Documents\\Max 9",
			shared: "D:\\ProgramData\\Max 9",
		});
	});
});

describe("Windows paths", () => {
	test("Max's drive form becomes a system path, and back", () => {
		expect(fromMaxPath("C:/Users/me/a b.maxpat", volumes, "win32")).toBe("C:\\Users\\me\\a b.maxpat");
		expect(toMaxPath("C:\\Users\\me\\a b.maxpat", volumes, "win32")).toBe("C:/Users/me/a b.maxpat");
	});
	test("a path that is a system path already, or a bare name, keeps its meaning", () => {
		expect(fromMaxPath("C:\\Users\\me\\a.maxpat", volumes, "win32")).toBe("C:\\Users\\me\\a.maxpat");
		expect(fromMaxPath("dmx.js", volumes, "win32")).toBe("dmx.js");
	});
	test("on macOS the same text names a volume", () => {
		expect(fromMaxPath("C:/a.maxpat", volumes, "darwin")).toBe("/no volumes/C/a.maxpat");
		expect(toMaxPath("/no volumes/C/a.maxpat", volumes, "darwin")).toBe("C:/a.maxpat");
	});
});

test("isInApp: files of the application, not those of the user's Max 9 folder", () => {
	expect(isInApp("/Applications/Max.app/Contents/Resources/C74/help/a.maxhelp", "darwin")).toBe(true);
	expect(isInApp("/Users/me/Documents/Max 9/Library/a.js", "darwin")).toBe(false);
	expect(isInApp("D:\\Audio\\Cycling '74\\Max 9\\resources\\jsui\\a.js", "win32")).toBe(true);
	expect(isInApp("c:/program files/cycling '74/max 9/resources/jsui/a.js", "win32")).toBe(true);
	expect(isInApp("C:\\Users\\me\\Documents\\Max 9\\Library\\a.js", "win32")).toBe(false);
});
