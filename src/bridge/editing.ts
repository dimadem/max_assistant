/**
 * The commands that edit: create, connect, disconnect, delete. They run against
 * the current level of the target (opened if needed); a successful one is
 * answered with a fresh snapshot.
 */

import type { BoxSpec, BridgeCommands, BridgeEdit } from "../shared/bridge-contract.ts";
import type { Connection, PatchContext } from "../shared/patch.ts";
import { xywh } from "./box.ts";
import type { Handlers, Outcome } from "./handler.ts";
import { layout, originBelow } from "./layout.ts";
import { currentLevel, listObjects, startAt } from "./location.ts";
import { notFound, objectsById, rememberText, snapshot, uniqueName } from "./snapshot.ts";
import { findTarget, openTarget } from "./target.ts";

type Params<K extends BridgeEdit> = BridgeCommands[K]["params"];
/** What an edit gives: whether the patch is another now, and its result but for the snapshot, which `onCurrentLevel` adds. */
type Edited<K extends BridgeEdit> = Outcome<{
	changed: boolean;
	result: Omit<BridgeCommands[K]["result"], "context">;
}>;

// Max reads the text itself, as when it is typed: numbers keep their point, quotes and "\" work. A message or a comment
// takes it through `@text`, commas, ";" and "$1" as they are; not one that starts with "@", which would be the next
// attribute (all Max 9.2.2). That one is `set`, in atoms: a number has to be one, a string "0.5" would stay a symbol.
function newBox(patcher: Patcher, { box, text }: BoxSpec, x: number, y: number): Maxobj {
	if (box === "object") return patcher.newdefault(x, y, text);
	if (!text.startsWith("@")) return patcher.newdefault(x, y, box, "@text", text);
	const obj = patcher.newdefault(x, y, box);
	const words = text.match(/[,;]|[^\s,;]+/g) ?? [];
	obj.message("set", ...words.map((word) => (Number.isFinite(Number(word)) ? Number(word) : word)));
	return obj;
}

function isBogus(obj: Maxobj): boolean {
	return !obj.maxclass || obj.maxclass === "jbogus";
}

// The box gets a free name made from `name`, or without one from the kind of box.
function createBox(
	patcher: Patcher,
	spec: BoxSpec & { name: string | null; x: number; y: number },
): Outcome<{ id: string; obj: Maxobj }> {
	const isObject = spec.box === "object";
	if (isObject && !spec.text) return { ok: false, error: "empty text" };
	let obj: Maxobj;
	try {
		obj = newBox(patcher, spec, spec.x, spec.y);
	} catch (e) {
		return { ok: false, error: `newdefault failed: ${e}` };
	}
	if (isBogus(obj)) {
		try {
			patcher.remove(obj);
		} catch {}
		if (!isObject) return { ok: false, error: `could not create a ${spec.box} box` };
		const [name] = spec.text.split(/\s/);
		return { ok: false, error: `"${name}" is not a Max object — use search_objects to find the right name` };
	}
	const id = uniqueName(patcher, spec.name || (isObject ? "mcp" : spec.box));
	obj.varname = id;
	if (!isObject) rememberText(obj, spec.text);
	return { ok: true, id, obj };
}

function hasCord(src: Maxobj, outlet: number, dst: Maxobj, inlet: number): boolean {
	return src.patchcords.outputs.some((c) => c.srcoutlet === outlet && c.dstinlet === inlet && c.dstobject === dst);
}

// Makes the cord, or finds it `made` already. Inlet/outlet counts aren't
// readable from [v8] (Max 9.2), so connect and then verify the cord exists —
// Max silently ignores out-of-range ports. The ports are checked by `typeof`
// too: a command is JSON, taken as the contract types it.
function connect(
	patcher: Patcher,
	objects: Map<string, Maxobj | null>,
	{ from, outlet, to, inlet }: Connection,
): Outcome<{ made: boolean }> {
	const src = objects.get(from);
	if (!src) return { ok: false, error: `source ${notFound(from)}` };
	const dst = objects.get(to);
	if (!dst) return { ok: false, error: `destination ${notFound(to)}` };
	if (typeof outlet !== "number" || outlet < 0) return { ok: false, error: `invalid outlet ${outlet}` };
	if (typeof inlet !== "number" || inlet < 0) return { ok: false, error: `invalid inlet ${inlet}` };
	if (hasCord(src, outlet, dst, inlet)) return { ok: true, made: false };
	try {
		patcher.connect(src, outlet, dst, inlet);
	} catch (e) {
		return { ok: false, error: `connect failed: ${e}` };
	}
	if (hasCord(src, outlet, dst, inlet)) return { ok: true, made: true };
	return {
		ok: false,
		error: `Max refused the cord (outlet ${outlet} or inlet ${inlet} doesn't exist, or a signal outlet → control-only inlet). Check ports with get_object_docs.`,
	};
}

// Partial success: see `failed`.
function createObjects(cmd: Params<"create_objects">, patcher: Patcher): Edited<"create_objects"> {
	const origin = originBelow(listObjects(patcher).map((obj) => xywh(obj.rect)));
	const created = new Map<string, Maxobj | null>(); // by the name asked for; `null`: it failed
	const objects = [];
	const failed: BridgeCommands["create_objects"]["result"]["failed"] = { objects: [], connections: [] };
	for (const spec of layout(cmd.objects, cmd.connections, origin)) {
		const { name } = spec;
		const box = createBox(patcher, spec);
		if (name !== null) created.set(name, box.ok ? box.obj : null);
		if (box.ok) objects.push({ name, id: box.id });
		else failed.objects.push({ name, error: box.error });
	}
	// A name of this command wins over an id of the level.
	const ends = new Map([...objectsById(patcher), ...created]);
	let connected = 0;
	let made = 0;
	for (const cord of cmd.connections) {
		const end = connect(patcher, ends, cord);
		if (!end.ok) failed.connections.push({ ...cord, error: end.error });
		else {
			connected++;
			if (end.made) made++;
		}
	}
	return { ok: true, changed: objects.length + made > 0, result: { objects, connected, failed } };
}

function connectObjects(cmd: Params<"connect_objects">, patcher: Patcher): Edited<"connect_objects"> {
	const cord = connect(patcher, objectsById(patcher), cmd);
	return cord.ok ? { ok: true, changed: cord.made, result: {} } : cord;
}

function disconnectObjects(cmd: Params<"disconnect_objects">, patcher: Patcher): Edited<"disconnect_objects"> {
	const objects = objectsById(patcher);
	const src = objects.get(cmd.from);
	const dst = objects.get(cmd.to);
	if (!src || !dst) return { ok: false, error: notFound(src ? cmd.to : cmd.from) };
	if (!hasCord(src, cmd.outlet, dst, cmd.inlet)) {
		return { ok: false, error: `no patchcord ${cmd.from}:${cmd.outlet} → ${cmd.to}:${cmd.inlet}` };
	}
	patcher.disconnect(src, cmd.outlet, dst, cmd.inlet);
	return { ok: true, changed: true, result: {} };
}

function deleteObject(cmd: Params<"delete_object">, patcher: Patcher): Edited<"delete_object"> {
	const obj = objectsById(patcher).get(cmd.id);
	if (!obj) return { ok: false, error: notFound(cmd.id) };
	patcher.remove(obj);
	return { ok: true, changed: true, result: {} };
}

// Runs `edit` on the level the caller saw and answers a success with that level as it is now.
// The reference does not say that scripting marks a patch as modified. It is
// marked here ([thispatcher]'s `dirty`), at the top: the edit counts as unsaved
// for close_patch, and Max asks before it closes the window.
function onCurrentLevel<Cmd, Result>(
	edit: (cmd: Cmd, patcher: Patcher) => Outcome<{ changed: boolean; result: Result }>,
): (cmd: Cmd) => Outcome<Result & { context: PatchContext }> {
	return (cmd) => {
		const found = findTarget();
		if (!found.ok) return found;
		let { target } = found;
		if (!target) {
			target = openTarget();
			startAt(target);
		}
		const at = currentLevel(target);
		if (!at.ok) return at;
		const edited = edit(cmd, at.patcher);
		if (!edited.ok) return edited;
		if (edited.changed) target.p.message("dirty");
		return { ok: true, ...edited.result, context: snapshot(at) };
	};
}

export const editingCommands: Handlers<BridgeEdit> = {
	create_objects: onCurrentLevel(createObjects),
	connect_objects: onCurrentLevel(connectObjects),
	disconnect_objects: onCurrentLevel(disconnectObjects),
	delete_object: onCurrentLevel(deleteObject),
};
