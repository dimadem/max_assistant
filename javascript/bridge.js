/**
 * bridge.js — runs in [v8]. Executes patch commands for the assistant.
 *
 * Transports (same commands, same results):
 *  - message: [node.script] sends `command <json>`; we answer with
 *    `bridgeResult <json>` on outlet 0.
 *  - HTTP (Max 9.2+, `[v8 bridge.js http]`): this object serves
 *    POST 127.0.0.1:<port>/command itself and writes <root>/.bridge.json
 *    { port, token } — no [node.script] needed for MCP clients.
 * No polling, no auto-saving.
 *
 * Command JSON: { type, ...params } — the contract (params and results of
 * every command) is typed in src/types/bridge.ts; keep in sync. Replies are
 * { ok: true, ...result } or { ok: false, error }; every field of a result is
 * always sent (absent values are null).
 * Box specs arrive tokenised: { box, atoms, text } (see src/box-spec.ts).
 * Every mutation result carries a fresh `context` snapshot
 * { patch, boxes, connections: [{ from, outlet, to, inlet }] } (box ids).
 * `pin` / `unpin` messages lock the target patch.
 * Outlet `target <json>` reports the current target { name, pinned } on change.
 */

autowatch = 1;
inlets = 1;
outlets = 1;
const jsthis = this; // the [v8] object; `this` is not reliable inside callbacks

const VERSION = "v28";
post(`bridge.js ${VERSION} loaded\n`);

// ---------- helpers ---------------------------------------------------------

function topLevel(p) {
	let cur = p;
	while (cur.parentpatcher) cur = cur.parentpatcher;
	return cur;
}

function rectEquals(a, b) {
	return a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function sameObj(a, b) {
	if (!a || !b) return false;
	if (a === b) return true;
	if (a.varname && a.varname === b.varname) return true;
	return a.maxclass === b.maxclass && rectEquals(a.rect, b.rect);
}

function samePatcher(a, b) {
	if (!a || !b) return false;
	if (a === b) return true;
	try {
		return a.wind.title === b.wind.title && a.filepath === b.filepath;
	} catch (_) {
		return false;
	}
}

// A freed Patcher can't be probed safely (any access prints "bad object"),
// but a Maxobj has `valid`. So remembered patches are entries
// { p, title, sentinel } and liveness is checked via an object inside them.
function safeValid(obj) {
	try {
		return !!obj && !!obj.valid; // Max returns 1, not true
	} catch (_) {
		return false;
	}
}

function remember(p) {
	if (!p) return null;
	let sentinel = null;
	let title = "";
	try {
		const first = p.firstobject;
		if (first?.valid) sentinel = first;
		title = cleanTitle(p.wind.title || p.name || "");
	} catch (_) {}
	return { p, title, sentinel };
}

// Empty patches have no sentinel: assumed alive until the user focuses another
// patch (the tracker replaces the entry) — they get one after the first edit.
function alive(e) {
	return !!e && (e.sentinel ? safeValid(e.sentinel) : true);
}

function isBogus(obj) {
	return !obj?.maxclass || obj.maxclass === "jbogus";
}

// ---------- target patcher --------------------------------------------------
//
// Embedded: the assistant sits inside the user's patch (bpatcher/abstraction)
//   → edit that top-level patch, hiding and protecting the hosting box.
// Standalone (assistant.maxpat is its own window) → edit the most recently
//   focused OTHER patcher window; open a new one only when a mutation needs it.

let createdTarget = null; // entry: window we opened ourselves
let lastFocused = null; // entry: last patch window the user was in (not the assistant)
let pinned = null; // entry: patch locked via 📌 — wins over focus

// max.frontpatcher is null while commands arrive (e.g. while Claude Desktop
// or the chat's jweb has focus), so remember the user's patch as they work.
// Every 150 ms: read the front window (always live) and check sentinels only.
const focusTracker = new Task(() => {
	try {
		const front = max.frontpatcher;
		if (front) {
			const top = topLevel(front);
			if (!samePatcher(top, ownTop())) lastFocused = remember(top);
		}
		reportTarget(false);
	} catch (_) {
		// a window closing mid-tick — the next tick sees a consistent state
	}
});

let reported = "";
function cleanTitle(title) {
	return String(title).replace(/\s*\((unlocked|presentation|locked)\)\s*$/i, "");
}
// node.script asks for this once it's ready (earlier reports are dropped).
function report() {
	reportTarget(true);
}
// force: send even when nothing changed since the last report.
function reportTarget(force) {
	const e = pickEntry();
	const state = JSON.stringify({
		name: e ? e.title : isStandalone() ? "" : cleanTitle(ownTop().name || ""),
		pinned: alive(pinned),
		embedded: !isStandalone(),
	});
	if (force || state !== reported) {
		reported = state;
		outlet(0, "target", state);
	}
}

function pin() {
	const e = pickEntry();
	if (e && isStandalone()) pinned = e;
	reportTarget(true);
}

function unpin() {
	pinned = null;
	reportTarget(true);
}
focusTracker.interval = 150;
focusTracker.repeat();

function ownTop() {
	return topLevel(jsthis.patcher);
}

function hostBox() {
	let p = jsthis.patcher;
	let box = null;
	while (p.parentpatcher) {
		box = p.box;
		p = p.parentpatcher;
	}
	return box;
}

function isStandalone() {
	return !hostBox() && /^(assistant|bridge)(\.maxpat)?$/.test(ownTop().name || "");
}

// Standalone mode only: which remembered patch to use (no patcher access).
function pickEntry() {
	if (!isStandalone()) return null;
	if (alive(pinned)) return pinned;
	if (alive(lastFocused)) return lastFocused;
	if (alive(createdTarget)) return createdTarget;
	return null;
}

function pickTarget(allowCreate) {
	const own = ownTop();
	if (!isStandalone()) return own;
	const e = pickEntry();
	if (e) return e.p;
	if (!allowCreate) return null;
	const p = new Patcher(80, 80, 780, 620);
	p.wind.visible = 1;
	p.wind.title = "assistant work";
	createdTarget = remember(p);
	createdTarget.title = "assistant work";
	post("bridge: opened a new patcher for the assistant\n");
	return p;
}

// After an edit the target is known to be alive: re-pick its sentinel, since
// the edit may have deleted it (else the patch would look closed) or the patch
// may have been empty until now.
function refreshEntries(target) {
	for (const e of [pinned, lastFocused, createdTarget]) {
		if (e && e.p === target) e.sentinel = remember(target)?.sentinel || null;
	}
}

// ---------- stable ids + snapshot -------------------------------------------
//
// Objects without a varname get `obj-<n>` ids that live as long as the object
// and are never reused, so deleting one object can't re-point another id.

let registry = []; // [{ obj, id }]
let registryOwner = ""; // title of the patch the registry belongs to
let nextObjId = 1;

function clearIds() {
	registry = [];
	nextObjId = 1;
}

function idFor(obj) {
	if (obj.varname) return obj.varname;
	for (const r of registry) {
		if (sameObj(r.obj, obj)) {
			r.obj = obj;
			return r.id;
		}
	}
	const id = `obj-${nextObjId++}`;
	registry.push({ obj, id });
	return id;
}

// Maxobj.rect is [left, top, right, bottom]; expose [x, y, width, height]
// like .maxpat's patching_rect.
function xywh(r) {
	if (!r || r.length < 4) return r;
	const round = (n) => Math.round(n * 100) / 100;
	const h = r[3] - r[1];
	return [round(r[0]), round(r[1]), round(r[2] - r[0]), round(h > 0 ? h : 22)]; // new boxes report 0 height until drawn
}

function isSelected(obj) {
	try {
		return obj.selected === true || obj.selected === 1;
	} catch (_) {
		return false;
	}
}

function boxText(obj) {
	try {
		return obj.boxtext || "";
	} catch (_) {
		return "";
	}
}

function listObjects(target) {
	const skip = hostBox();
	const objs = [];
	target.apply((obj) => {
		if (!sameObj(obj, skip)) objs.push(obj);
		return true;
	});
	return objs;
}

function snapshot(target) {
	const objs = listObjects(target);
	const owner = remember(target)?.title || "";
	if (owner !== registryOwner) {
		clearIds();
		registryOwner = owner;
	}
	// drop freed objects BEFORE touching them (avoids "bad object" spam)
	registry = registry.filter((r) => safeValid(r.obj) && objs.some((o) => sameObj(o, r.obj)));

	const ids = objs.map(idFor);
	const idOf = (o) => {
		for (let i = 0; i < objs.length; i++) if (sameObj(objs[i], o)) return ids[i];
		return null;
	};
	const boxes = objs.map((obj, i) => ({
		id: ids[i],
		maxclass: obj.maxclass,
		text: boxText(obj) || knownText[obj.varname] || "",
		rect: xywh(obj.rect),
		inlets: null, // port counts aren't readable from [v8] (Max 9.2)
		outlets: null,
		selected: isSelected(obj),
	}));
	const connections = [];
	objs.forEach((obj, i) => {
		for (const c of obj.patchcords?.outputs || []) {
			const to = idOf(c.dstobject);
			if (to) connections.push({ from: ids[i], outlet: c.srcoutlet, to, inlet: c.dstinlet });
		}
	});
	let name = "";
	try {
		name = cleanTitle(target.wind.title || target.name || "");
	} catch (_) {
		name = target.name || "";
	}
	return { patch: name, boxes, connections };
}

function resolveById(target, id) {
	if (!id) return null;
	let obj = null;
	const byName = target.getnamed(id);
	if (byName?.maxclass) obj = byName;
	else {
		snapshot(target); // make sure registry is current
		for (const r of registry) if (r.id === id) obj = r.obj;
	}
	if (!obj?.maxclass) return null;
	return sameObj(obj, hostBox()) ? null : obj; // never touch the assistant
}

function nameInUse(target, name) {
	return !!target.getnamed(name)?.maxclass;
}

function uniqueName(target, base) {
	const clean = String(base || "mcp").replace(/[^A-Za-z0-9_]/g, "_");
	if (!nameInUse(target, clean)) return clean;
	for (let i = 2; i < 10000; i++) {
		const n = `${clean}_${i}`;
		if (!nameInUse(target, n)) return n;
	}
	return `${clean}_${Date.now()}`;
}

// ---------- operations ------------------------------------------------------
//
// Message / comment boxes, verified in Max 9.2 (/probe): `set` with "," / ";"
// as separate atoms gives a real comma (`1 10, 0 500`). setboxattr/setattr
// ("text") do nothing, and `boxtext` reads back EMPTY for message boxes — so
// we remember what we wrote.

const knownText = {}; // varname → content of message boxes we created

// spec: { box, atoms, text, x, y, name?, varname? } — atoms come tokenised from TS.
function createOne(target, spec) {
	const atoms = spec.atoms || [];
	const isObject = spec.box !== "message" && spec.box !== "comment";
	if (isObject && atoms.length === 0) return { ok: false, error: "empty text" };
	if (spec.varname && nameInUse(target, spec.varname)) {
		return { ok: false, error: `varname collision: ${spec.varname}` };
	}
	const args = isObject ? atoms : [spec.box];
	let obj;
	try {
		obj = target.newdefault.apply(target, [spec.x, spec.y].concat(args));
	} catch (e) {
		return { ok: false, error: `newdefault failed: ${e}` };
	}
	if (isBogus(obj)) {
		if (!isObject) return { ok: false, error: `could not create a ${spec.box} box` };
		try {
			if (obj) target.remove(obj);
		} catch (_) {}
		return { ok: false, error: `"${atoms[0]}" is not a Max object — use search_objects to find the right name` };
	}
	if (!isObject && atoms.length) {
		try {
			obj.message.apply(obj, ["set"].concat(atoms));
		} catch (e) {
			return { ok: false, error: `setting ${spec.box} text failed: ${e}` };
		}
	}
	const name = spec.varname || uniqueName(target, spec.name || (isObject ? "mcp" : spec.box));
	obj.varname = name;
	if (!isObject) knownText[name] = String(spec.text || "");
	return { ok: true, id: name, obj, maxclass: obj.maxclass };
}

function hasCord(src, outlet, dst, inlet) {
	return (src.patchcords?.outputs || []).some(
		(c) => c.srcoutlet === outlet && c.dstinlet === inlet && sameObj(c.dstobject, dst),
	);
}

// Inlet/outlet counts aren't readable from [v8] (Max 9.2), so connect and
// then verify the cord exists — Max silently ignores out-of-range ports.
// Returns an error message, or null when the cord is in place.
function connectObjs(target, src, outlet, dst, inlet) {
	if (typeof outlet !== "number" || outlet < 0) return `invalid outlet ${outlet}`;
	if (typeof inlet !== "number" || inlet < 0) return `invalid inlet ${inlet}`;
	if (hasCord(src, outlet, dst, inlet)) return null; // already connected
	try {
		target.connect(src, outlet, dst, inlet);
	} catch (e) {
		return `connect failed: ${e}`;
	}
	if (!hasCord(src, outlet, dst, inlet)) {
		return `Max refused the cord (outlet ${outlet} or inlet ${inlet} doesn't exist, or a signal outlet → control-only inlet). Check ports with get_object_docs.`;
	}
	return null;
}

// cord: { from, outlet, to, inlet } → its two objects, or an error.
function resolveCord(target, cord) {
	const src = resolveById(target, cord.from);
	if (!src) return { src: null, dst: null, error: `source object not found: ${cord.from}` };
	const dst = resolveById(target, cord.to);
	if (!dst) return { src: null, dst: null, error: `destination object not found: ${cord.to}` };
	return { src, dst, error: null };
}

const queries = {
	get_context() {
		const target = pickTarget(false);
		if (target) return { ok: true, context: snapshot(target), note: null };
		return {
			ok: true,
			context: { patch: "", boxes: [], connections: [] },
			note: "No patch window found besides the assistant. A new one will be opened on the first edit.",
		};
	},
};

// Mutations run against the target (opened if needed); a successful one is
// answered with a fresh snapshot (added in execute).
const mutations = {
	create_object(cmd, target) {
		const r = createOne(target, cmd);
		return r.ok ? { ok: true, id: r.id, maxclass: r.maxclass } : r;
	},

	connect_objects(cmd, target) {
		const { src, dst, error } = resolveCord(target, cmd);
		if (error) return { ok: false, error };
		const err = connectObjs(target, src, cmd.outlet, dst, cmd.inlet);
		return err ? { ok: false, error: err } : { ok: true };
	},

	disconnect_objects(cmd, target) {
		const { src, dst, error } = resolveCord(target, cmd);
		if (error) return { ok: false, error };
		if (!hasCord(src, cmd.outlet, dst, cmd.inlet)) {
			return { ok: false, error: `no patchcord ${cmd.from}:${cmd.outlet} → ${cmd.to}:${cmd.inlet}` };
		}
		target.disconnect(src, cmd.outlet, dst, cmd.inlet);
		return { ok: true };
	},

	delete_object(cmd, target) {
		const obj = resolveById(target, cmd.id);
		if (!obj) return { ok: false, error: `object not found: ${cmd.id}` };
		target.remove(obj);
		return { ok: true };
	},

	create_fragment(cmd, target) {
		const created = {}; // local name → Maxobj
		const objects = [];
		const errors = [];
		for (const spec of cmd.objects || []) {
			const r = createOne(target, spec);
			if (r.ok) {
				created[spec.name] = r.obj;
				objects.push({ name: spec.name, id: r.id });
			} else {
				errors.push(`object "${spec.name}" (${spec.text || spec.box}): ${r.error}`);
			}
		}
		const resolve = (ref) => created[ref] || resolveById(target, ref);
		let connected = 0;
		for (const c of cmd.connections || []) {
			const cord = `connection ${c.from}:${c.outlet} → ${c.to}:${c.inlet}`;
			const src = resolve(c.from);
			const dst = resolve(c.to);
			if (!src || !dst) {
				errors.push(`${cord}: unknown ${src ? c.to : c.from}`);
				continue;
			}
			const err = connectObjs(target, src, c.outlet, dst, c.inlet);
			if (err) errors.push(`${cord}: ${err}`);
			else connected++;
		}
		return { ok: true, objects, connected, errors }; // partial success: see `errors`
	},
};

function reply(payload) {
	outlet(0, "bridgeResult", JSON.stringify(payload));
}

// Runs one command; both transports go through here.
function execute(cmd) {
	try {
		if (queries[cmd.type]) return queries[cmd.type](cmd);
		const mutation = mutations[cmd.type];
		if (!mutation) return { ok: false, error: `unknown command: ${cmd.type}` };
		const target = pickTarget(true);
		const result = mutation(cmd, target);
		refreshEntries(target);
		return result.ok ? { ...result, context: snapshot(target) } : result;
	} catch (e) {
		post(`bridge: ${cmd.type} failed: ${e}\n${e?.stack || ""}\n`);
		return { ok: false, error: `bridge exception: ${e}` };
	}
}

// Entry point: `command <json>` (Max may split the symbol into atoms — rejoin).
function command(...atoms) {
	let cmd = null;
	try {
		cmd = JSON.parse(atoms.join(" "));
	} catch (e) {
		post(`bridge: bad command JSON: ${e}\n`);
		return;
	}
	const { requestId, ...rest } = cmd;
	reply({ requestId, ...execute(rest) });
}

// ---------- HTTP transport (Max 9.2+) ---------------------------------------
//
// `[v8 bridge.js http]` serves the same endpoint [node.script] used to:
// POST /command with header x-bridge-token, body { type, ...params }.
// The server handle lives in a Global so a script reload (autowatch) can close
// the previous one instead of leaking its port.

const HTTP_ENABLED = jsarguments.indexOf("http") > 0;
const FIRST_PORT = 7474;
const PORT_ATTEMPTS = 20;
const shared = new Global("max_assistant_bridge");
let ownServer = null; // the server this instance started (shared.server may be a newer one)

function makeToken() {
	let t = "";
	for (let i = 0; i < 4; i++)
		t += Math.floor(Math.random() * 0xffffffff)
			.toString(16)
			.padStart(8, "0");
	return t;
}

// <root>/javascript/bridge.js → <root>
function projectRoot() {
	const f = new File("bridge.js", "read");
	const folder = String(f.foldername || "");
	f.close();
	return folder.replace(/\/+$/, "").replace(/\/[^/]+$/, "");
}

function writeBridgeInfo(info) {
	const path = `${projectRoot()}/.bridge.json`;
	const f = new File(path, "write");
	if (!f.isopen) {
		post(`bridge: could not write ${path}\n`);
		return;
	}
	f.eof = 0;
	f.writestring(JSON.stringify(info));
	f.close();
	post(`bridge: HTTP on 127.0.0.1:${info.port}, info → ${path}\n`);
}

function handleHttp(req, res, token) {
	const send = (status, body) => {
		res.writeHead(status, { "content-type": "application/json" });
		res.end(JSON.stringify(body));
	};
	if (req.method !== "POST" || req.url !== "/command") return send(404, { ok: false, error: "not found" });
	if (req.headers["x-bridge-token"] !== token) return send(403, { ok: false, error: "bad token" });
	return req.text().then((text) => {
		let cmd;
		try {
			cmd = JSON.parse(text);
		} catch (_) {
			return send(400, { ok: false, error: "invalid JSON" });
		}
		if (typeof cmd.type !== "string") return send(400, { ok: false, error: "missing type" });
		send(200, execute(cmd));
	});
}

function listenHttp(http, port, attemptsLeft) {
	const token = makeToken();
	const server = http.createServer((req, res) => handleHttp(req, res, token));
	let settled = false;
	const retry = (why) => {
		if (settled) return;
		settled = true;
		try {
			server.close();
		} catch (_) {}
		if (attemptsLeft > 1) listenHttp(http, port + 1, attemptsLeft - 1);
		else post(`bridge: HTTP server failed: ${why}\n`);
	};
	server.on("error", (e) => {
		if (!server.listening) retry(e?.message || String(e));
		else post(`bridge: HTTP error: ${e?.message || e}\n`);
	});
	try {
		server.listen(port, "127.0.0.1", () => {
			if (settled) return;
			settled = true;
			ownServer = server;
			shared.server = server;
			writeBridgeInfo({ port, token });
		});
	} catch (e) {
		retry(String(e));
	}
}

function closeServer(server) {
	try {
		if (server) server.close();
	} catch (_) {}
}

// Latest bridge wins: a (re)loading instance replaces whatever was serving.
function startHttp() {
	closeServer(shared.server);
	shared.server = null;
	let http;
	try {
		// biome-ignore lint/style/useNodejsImportProtocol: Max's v8 knows "http", not "node:http"
		http = require("http");
	} catch (e) {
		post(`bridge: HTTP transport needs Max 9.2+ (${e})\n`);
		return;
	}
	listenHttp(http, FIRST_PORT, PORT_ATTEMPTS);
}

// A freed instance closes only its own server — never a newer instance's.
function stopOwnHttp() {
	closeServer(ownServer);
	if (shared.server === ownServer) shared.server = null;
	ownServer = null;
}

if (HTTP_ENABLED) startHttp();

function reset() {
	createdTarget = null; // lastFocused/pinned are kept: they follow the user
	clearIds();
	for (const k of Object.keys(knownText)) delete knownText[k];
	registryOwner = "";
}

// Stop the tracker when [v8] reloads or the patch closes.
function notifydeleted() {
	focusTracker.cancel();
	stopOwnHttp();
}

// Top-level functions don't always reach Max's dispatch table in v8.
globalThis.command = command;
globalThis.notifydeleted = notifydeleted;
globalThis.reset = reset;
globalThis.pin = pin;
globalThis.report = report;
globalThis.unpin = unpin;
