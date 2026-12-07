import { expect, test } from "bun:test";
import { type BoxIdentity, sameObj, xywh } from "./box.ts";

const step: BoxIdentity = { varname: "", maxclass: "jpatcher", rect: [30, 90, 130, 112] };

test("a remembered subpatcher box is found again by class and rectangle", () => {
	const boxes: BoxIdentity[] = [
		{ varname: "osc", maxclass: "cycle~", rect: [30, 90, 130, 112] },
		{ varname: "", maxclass: "jpatcher", rect: [30, 150, 130, 172] },
		{ varname: "", maxclass: "jpatcher", rect: [30, 90, 130, 112] },
	];
	expect(boxes.findIndex((box) => sameObj(box, step))).toBe(2);
});

test("a name decides before class and rectangle: a named box is found after it was moved", () => {
	const named: BoxIdentity = { ...step, varname: "voice" };
	expect(sameObj({ varname: "voice", maxclass: "jpatcher", rect: [300, 300, 400, 322] }, named)).toBe(true);
});

test("boxes without a name at different places are different boxes", () => {
	expect(sameObj({ ...step, rect: [30, 91, 130, 113] }, step)).toBe(false);
	expect(sameObj({ ...step, maxclass: "newobj" }, step)).toBe(false);
});

test("two unnamed boxes of one class on the same spot cannot be told apart", () => {
	expect(sameObj({ ...step }, step)).toBe(true);
});

test("nothing is the same as no box", () => {
	expect(sameObj(step, null)).toBe(false);
	expect(sameObj(null, null)).toBe(false);
});

test("xywh turns Max's edges into position and size, to two decimals", () => {
	expect(xywh([30, 20, 330, 40])).toEqual([30, 20, 300, 20]);
	expect(xywh([10.004, 20.006, 60.5, 42.123])).toEqual([10, 20.01, 50.5, 22.12]);
});

test("xywh gives a box that was not drawn yet the default height", () => {
	expect(xywh([40, 80, 140, 80])).toEqual([40, 80, 100, 22]);
});
