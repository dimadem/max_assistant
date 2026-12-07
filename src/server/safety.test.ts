import { expect, test } from "bun:test";
import { toBoxSpec } from "./box-spec.ts";
import { refusal } from "./safety.ts";

const refused = (text: string) => refusal(toBoxSpec(text, null));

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
	]) {
		expect(refused(text)).toContain("add this object to the patch by hand");
	}
});

test("names the refused class and ignores letter case", () => {
	expect(refused("  JS evil.js")).toStartWith('"js" runs code inside Max');
});

test("lets ordinary objects through, also ones that merely start alike", () => {
	for (const text of ["cycle~ 440", "jit.gl.gridshape", "v8x", "node.scriptx", "route js v8"]) {
		expect(refused(text)).toBeNull();
	}
});

test("message and comment boxes are text, not objects", () => {
	expect(refusal(toBoxSpec("v8 evil.js", "message"))).toBeNull();
	expect(refusal(toBoxSpec("js", "comment"))).toBeNull();
	expect(refused("message js")).toBeNull();
});
