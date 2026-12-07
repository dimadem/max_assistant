import { expect, test } from "bun:test";
import type { BridgeCommands } from "../shared/bridge-contract.ts";
import type { Box } from "../shared/patch.ts";
import { fragmentReport } from "./fragment.ts";

const box = (id: string, text: string): Box => ({
	id,
	maxclass: "newobj",
	text,
	rect: [0, 0, 60, 22],
	inlets: null,
	outlets: null,
	selected: false,
	subpatcher: false,
});
const outlet = { id: 0, type: "signal", digest: "Output" };
const reference = (name: string) =>
	name === "cycle~"
		? {
				name,
				category: "",
				digest: "",
				description: "",
				inlets: [],
				outlets: [outlet],
				arguments: [],
				messages: [],
				attributes: [],
				seealso: [],
			}
		: null;

// "osc" was renamed by the bridge (the name was taken), "gain" already existed.
const result: BridgeCommands["create_fragment"]["result"] = {
	objects: [{ name: "osc", id: "osc_2" }],
	connected: 1,
	failed: {
		objects: [{ name: "bad", error: '"sine~" is not a Max object' }],
		connections: [
			{ from: "osc", outlet: 4, to: "gain", inlet: 0, error: "Max refused the cord" },
			{ from: "osc", outlet: 0, to: "bad", inlet: 0, error: "object not found: bad" },
		],
	},
	context: {
		patch: "demo",
		path: [],
		boxes: [box("osc", "phasor~"), box("osc_2", "cycle~ 440"), box("gain", "*~ 0.2")],
		connections: [],
	},
};

test("lists refused boxes with the bridge's failures and hints the refused cord by its real id", () => {
	const refused = [{ name: "code", error: "refused" }];
	expect(fragmentReport(result, refused, reference)).toEqual({
		objects: result.objects,
		connected: 1,
		failed: { objects: [...refused, ...result.failed.objects], connections: result.failed.connections },
		ports: { outlets: { "cycle~": [outlet] }, inlets: {}, note: expect.any(String) },
	});
});

test("nothing failed → empty lists, no hints", () => {
	const clean = { ...result, failed: { objects: [], connections: [] } };
	expect(fragmentReport(clean, [], reference)).toMatchObject({ failed: clean.failed, ports: null });
});
