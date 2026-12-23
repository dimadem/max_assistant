import { expect, test } from "bun:test";
import { layout, originBelow } from "./layout.ts";

const free = (name: string | null) => ({ name, x: null, y: null });
const cord = (from: string, to: string) => ({ from, outlet: 0, to, inlet: 0 });

test("rows follow signal flow, columns within a row", () => {
	const out = layout(
		[free("osc"), free("lfo"), free("mul"), free("dac")],
		[cord("osc", "mul"), cord("lfo", "mul"), cord("mul", "dac"), cord("dac", "already there")],
		{ x: 40, y: 100 },
	);
	const at = Object.fromEntries(out.map((o) => [o.name, [o.x, o.y]]));
	expect(at).toEqual({ osc: [40, 100], lfo: [190, 100], mul: [40, 150], dac: [40, 200] });
});

test("boxes without a name share the first row", () => {
	const out = layout([free(null), free(null), free("a")], [], { x: 0, y: 0 });
	expect(out.map(({ x, y }) => [x, y])).toEqual([
		[0, 0],
		[150, 0],
		[300, 0],
	]);
});

test("keeps explicit coordinates and survives cycles", () => {
	const [a, b] = layout([{ name: "a", x: 5, y: null }, free("b")], [cord("a", "b"), cord("b", "a")], { x: 0, y: 7 });
	expect(a?.x).toBe(5);
	expect(b?.y).toBeGreaterThanOrEqual(7);
});

test("the origin goes below existing objects", () => {
	expect(originBelow([[100, 50, 60, 22]])).toEqual({ x: 100, y: 112 });
	expect(originBelow([])).toEqual({ x: 40, y: 40 });
});
