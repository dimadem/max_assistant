import { expect, test } from "bun:test";
import { type BoxRecord, fits, xywh } from "./box.ts";

const record: BoxRecord = { varname: "", maxclass: "jpatcher", rect: [30, 90, 130, 112], inside: "osc" };

test("a box without a name fits by class, rectangle and the name of its subpatcher", () => {
	expect(fits({ ...record }, record)).toBe(true);
	expect(fits({ ...record, varname: "named since" }, record)).toBe(true);
	expect(fits({ ...record, rect: [30, 91, 130, 113] }, record)).toBe(false);
	expect(fits({ ...record, maxclass: "newobj" }, record)).toBe(false);
	expect(fits({ ...record, inside: "filter" }, record)).toBe(false);
});

test("a box with a name fits by the name alone", () => {
	const named: BoxRecord = { ...record, varname: "voice" };
	expect(fits({ ...named, rect: [300, 300, 400, 322], inside: "filter" }, named)).toBe(true);
	expect(fits(record, named)).toBe(false);
});

test("xywh turns Max's edges into position and size, to two decimals", () => {
	expect(xywh([30, 20, 330, 40])).toEqual([30, 20, 300, 20]);
	expect(xywh([10.004, 20.006, 60.5, 42.123])).toEqual([10, 20.01, 50.5, 22.12]);
});

test("xywh gives a box that was not drawn yet the default height", () => {
	expect(xywh([40, 80, 140, 80])).toEqual([40, 80, 100, 22]);
});
