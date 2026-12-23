/**
 * Mutations: create, connect, disconnect, delete. They run against the current
 * level of the target (opened if needed); a successful one is answered with a
 * fresh snapshot.
 *
 * Message / comment boxes, verified in Max 9.2: `set` with "," / ";" as
 * separate atoms gives a real comma (`1 10, 0 500`). setboxattr/setattr
 * ("text") do nothing, and `boxtext` reads back EMPTY for message boxes — so
 * the bridge remembers what it wrote (snapshot.ts).
 */

import type { BoxSpec, BridgeCommands, BridgeMutation } from "../shared/bridge-contract.ts";
import type { Connection, PatchContext } from "../shared/patch.ts";
import { sameObj } from "./box.ts";
import type { Handlers, Outcome } from "./handler.ts";
import { sameLevel } from "./location.ts";
import { nameInUse, notFound, rememberText, resolveById, snapshot, uniqueName } from "./snapshot.ts";
import { findTarget, openTarget } from "./target.ts";

type Params<K extends BridgeMutation> = BridgeCommands[K]["params"];
/** What the edit of a mutation gives: its result but for the snapshot, which `mutation` adds. */
type Edited<K extends BridgeMutation> = Outcome<Omit<BridgeCommands[K]["result"], "context">>;

function isBogus(obj: Maxobj): boolean {
	return !obj.maxclass || obj.maxclass === "jbogus";
}

// The box gets the name `varname`, or with `null` a free one made from `name`
// (`null`: from the kind of box). Atoms come tokenised from TS.
function createOne(
	level: Patcher,
	spec: BoxSpec & { x: number; y: number },
	varname: string | null,
	name: string | null,
): Outcome<{ id: string; obj: Maxobj; maxclass: string }> {
	const atoms = spec.atoms;
	const isObject = spec.box !== "message" && spec.box !== "comment";
	if (isObject && atoms.length === 0) return { ok: false, error: "empty text" };
	if (varname && nameInUse(level, varname)) {
		return { ok: false, error: `varname collision: ${varname}` };
	}
	const args = isObject ? atoms : [spec.box];
	let obj: Maxobj;
	try {
		obj = level.newdefault(spec.x, spec.y, ...args);
	} catch (e) {
		return { ok: false, error: `newdefault failed: ${e}` };
	}
	if (isBogus(obj)) {
		if (!isObject) return { ok: false, error: `could not create a ${spec.box} box` };
		try {
			level.remove(obj);
		} catch {}
		return { ok: false, error: `"${atoms[0]}" is not a Max object — use search_objects to find the right name` };
	}
	if (!isObject && atoms.length) {
		try {
			obj.message("set", ...atoms);
		} catch (e) {
			return { ok: false, error: `setting ${spec.box} text failed: ${e}` };
		}
	}
	const id = varname || uniqueName(level, name || (isObject ? "mcp" : spec.box));
	obj.varname = id;
	if (!isObject) rememberText(level.getnamed(id) ?? obj, spec.text);
	return { ok: true, id, obj, maxclass: obj.maxclass };
}

function hasCord(src: Maxobj, outlet: number, dst: Maxobj, inlet: number): boolean {
	return src.patchcords.outputs.some(
		(c) => c.srcoutlet === outlet && c.dstinlet === inlet && sameObj(c.dstobject, dst),
	);
}

// Inlet/outlet counts aren't readable from [v8] (Max 9.2), so connect and
// then verify the cord exists — Max silently ignores out-of-range ports.
// Returns an error message, or null when the cord is in place. The ports are
// checked by `typeof` too: a command is JSON, taken as the contract types it.
function connectObjs(level: Patcher, src: Maxobj, outlet: number, dst: Maxobj, inlet: number): string | null {
	if (typeof outlet !== "number" || outlet < 0) return `invalid outlet ${outlet}`;
	if (typeof inlet !== "number" || inlet < 0) return `invalid inlet ${inlet}`;
	if (hasCord(src, outlet, dst, inlet)) return null; // already connected
	try {
		level.connect(src, outlet, dst, inlet);
	} catch (e) {
		return `connect failed: ${e}`;
	}
	if (!hasCord(src, outlet, dst, inlet)) {
		return `Max refused the cord (outlet ${outlet} or inlet ${inlet} doesn't exist, or a signal outlet → control-only inlet). Check ports with get_object_docs.`;
	}
	return null;
}

// The two objects of a cord.
function resolveCord(level: Patcher, cord: Connection): Outcome<{ src: Maxobj; dst: Maxobj }> {
	const src = resolveById(level, cord.from);
	if (!src) return { ok: false, error: `source ${notFound(cord.from)}` };
	const dst = resolveById(level, cord.to);
	if (!dst) return { ok: false, error: `destination ${notFound(cord.to)}` };
	return { ok: true, src, dst };
}

function createObject(cmd: Params<"create_object">, level: Patcher): Edited<"create_object"> {
	const r = createOne(level, cmd, cmd.varname, null);
	return r.ok ? { ok: true, id: r.id, maxclass: r.maxclass } : r;
}

function connectObjects(cmd: Params<"connect_objects">, level: Patcher): Edited<"connect_objects"> {
	const cord = resolveCord(level, cmd);
	if (!cord.ok) return cord;
	const error = connectObjs(level, cord.src, cmd.outlet, cord.dst, cmd.inlet);
	return error ? { ok: false, error } : { ok: true };
}

function disconnectObjects(cmd: Params<"disconnect_objects">, level: Patcher): Edited<"disconnect_objects"> {
	const cord = resolveCord(level, cmd);
	if (!cord.ok) return cord;
	if (!hasCord(cord.src, cmd.outlet, cord.dst, cmd.inlet)) {
		return { ok: false, error: `no patchcord ${cmd.from}:${cmd.outlet} → ${cmd.to}:${cmd.inlet}` };
	}
	level.disconnect(cord.src, cmd.outlet, cord.dst, cmd.inlet);
	return { ok: true };
}

function deleteObject(cmd: Params<"delete_object">, level: Patcher): Edited<"delete_object"> {
	const obj = resolveById(level, cmd.id);
	if (!obj) return { ok: false, error: notFound(cmd.id) };
	level.remove(obj);
	return { ok: true };
}

// Partial success: see `failed`.
function createFragment(cmd: Params<"create_fragment">, level: Patcher): Edited<"create_fragment"> {
	const created = new Map<string, Maxobj>(); // local name → Maxobj
	const objects = [];
	const failed: BridgeCommands["create_fragment"]["result"]["failed"] = { objects: [], connections: [] };
	for (const spec of cmd.objects) {
		const r = createOne(level, spec, null, spec.name);
		if (r.ok) {
			created.set(spec.name, r.obj);
			objects.push({ name: spec.name, id: r.id });
		} else {
			failed.objects.push({ name: spec.name, error: r.error });
		}
	}
	const resolve = (ref: string) => created.get(ref) || resolveById(level, ref);
	let connected = 0;
	for (const c of cmd.connections) {
		const src = resolve(c.from);
		const dst = resolve(c.to);
		const error = src && dst ? connectObjs(level, src, c.outlet, dst, c.inlet) : notFound(src ? c.to : c.from);
		if (error) failed.connections.push({ from: c.from, outlet: c.outlet, to: c.to, inlet: c.inlet, error });
		else connected++;
	}
	return { ok: true, objects, connected, failed };
}

// Runs `edit` on the level the caller saw and answers a success with that level as it is now.
// The reference does not say that scripting marks a patch as modified. It is
// marked here ([thispatcher]'s `dirty`), at the top: the edit counts as unsaved
// for close_patch, and Max asks before it closes the window.
function mutation<Cmd, Result>(
	edit: (cmd: Cmd, level: Patcher) => Outcome<Result>,
): (cmd: Cmd) => Outcome<Result & { context: PatchContext }> {
	return (cmd) => {
		const found = findTarget();
		if (!found.ok) return found;
		const target = found.target ?? openTarget();
		const at = sameLevel(target);
		if (!at.ok) return at;
		const result = edit(cmd, at.level);
		if (!result.ok) return result;
		target.p.message("dirty");
		return { ...result, context: snapshot(at.level) };
	};
}

export const mutations: Handlers<BridgeMutation> = {
	create_object: mutation(createObject),
	connect_objects: mutation(connectObjects),
	disconnect_objects: mutation(disconnectObjects),
	delete_object: mutation(deleteObject),
	create_fragment: mutation(createFragment),
};
