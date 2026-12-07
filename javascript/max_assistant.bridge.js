/**
 * max_assistant.bridge.js — runs in [v8]. Executes patch commands for the assistant.
 *
 * Used through the abstraction `[max_assistant.bridge <arguments>]`
 * (patchers/max_assistant.bridge.maxpat: `[v8 max_assistant.bridge.js #1 #2]`
 * plus the objects that feed it the Max console and the audio meters).
 *
 * Arguments, in any order: `http` — serve the bridge over HTTP (below);
 * `standalone` — the patch is only a host for the bridge, edit the user's
 * patch instead.
 *
 * Transports (same commands, same results):
 *  - message: [node.script] sends `command <json>`; we answer with
 *    `bridgeResult <json>` on outlet 0.
 *  - HTTP (Max 9.2+, `http` argument): this object serves
 *    POST 127.0.0.1:<port>/command itself and writes <root>/.bridge.json
 *    { port, token } — no [node.script] needed for MCP clients.
 * No polling, no auto-saving.
 *
 * Command JSON: { type, ...params } — the contract (params and results of
 * every command) is typed in src/types/bridge.ts; keep in sync. Replies are
 * { ok: true, ...result } or { ok: false, error }; every field of a result is
 * always sent (absent values are null). Every command answers at once.
 * Box specs arrive tokenised: { box, atoms, text } (see src/box-spec.ts).
 * Every mutation result carries a fresh `context` snapshot
 * { patch, path, boxes, connections: [{ from, outlet, to, inlet }] } (box ids)
 * of the level it edited: the target patch, or the subpatcher entered with
 * `open_subpatcher` (`path`).
 * `pin` / `unpin` messages and the `select_patch` command lock the target patch.
 * Outlet `target <json>` reports the current target { name, pinned } on change.
 */

autowatch = 1;
inlets = 1;
outlets = 1;
const jsthis = this; // the [v8] object; `this` is not reliable inside callbacks

const VERSION = "v35";
post(`max_assistant.bridge ${VERSION} loaded\n`);

// ---------- helpers ---------------------------------------------------------

// Climbs by `box`, not `parentpatcher`: a window made with `new Patcher` has
// this script's patcher as its parent, and no box.
function topLevel(p) {
	let cur = p;
	while (cur.box) cur = cur.box.patcher;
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
// Embedded (default): the bridge sits in the user's patch, directly or inside
//   a bpatcher → edit that top-level patch, hiding and protecting the hosting
//   box.
// Standalone (`standalone` argument, the abstraction typed straight into a
//   patch opened as its own window — the Extras patchers) → edit the most
//   recently focused OTHER patcher window; open a new one only when a mutation
//   needs it.

let createdTarget = null; // entry: window we opened ourselves
let lastFocused = null; // entry: last patch window the user was in (not one that hosts a bridge)
let pinned = null; // entry: patch locked via 📌 or select_patch — wins over focus
let openPatches = []; // entries: the other patch windows, as of the last tick with Max in front

// Every bridge registers the patch that hosts it in the shared Global, so that
// no bridge takes the host of another (both Extras patchers open) for the
// user's patch. The sentinel of such an entry is the [v8] box: valid for as
// long as that bridge runs.
let ownHost = null;

function bridgeHosts() {
	if (!ownHost) {
		ownHost = { ...remember(ownTop()), sentinel: jsthis.box };
		shared.hosts = [...(shared.hosts || []), ownHost];
	}
	shared.hosts = shared.hosts.filter(alive); // a bridge that went without notifydeleted
	return shared.hosts;
}

function isHost(p, hosts) {
	return hosts.some((host) => samePatcher(p, host.p));
}

// The top-level patcher windows from `wind` to the back of Max's window list,
// without those that host a bridge. The list holds visible patcher windows
// only; those of subpatchers have a box.
function patchWindows(wind, hosts) {
	const entries = [];
	for (let w = wind; w; w = w.next) {
		const p = w.assoc;
		if (!p.box && !isHost(p, hosts)) entries.push(remember(p));
	}
	return entries;
}

// max.frontpatcher is null while commands arrive (e.g. while Claude Desktop
// or the chat's jweb has focus), and the window list can only be walked
// backwards from a window, so remember the user's patches as they work.
// Every 150 ms: read the windows (always live) and check sentinels only.
const focusTracker = new Task(() => {
	try {
		const hosts = bridgeHosts();
		const front = max.frontpatcher;
		if (front) {
			const top = topLevel(front);
			if (!isHost(top, hosts)) lastFocused = remember(top);
			openPatches = patchWindows(front.wind, hosts);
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
		pinned: !!pinned,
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

// Arguments are matched by name: the abstraction passes them on as `#1 #2`, and
// what an unfilled `#n` turns into is not documented.
const STANDALONE = jsarguments.indexOf("standalone") > 0;

// jsthis.patcher is the abstraction and its parent the patch the abstraction
// was typed into. Only when that patch is a window of its own is the bridge
// standalone: an Extras patcher hosted in a bpatcher is embedded there, and so
// is a bare [v8].
function isStandalone() {
	const host = jsthis.patcher.parentpatcher;
	return STANDALONE && !!host && !host.parentpatcher;
}

// Embedded only: the box of the edited patch that holds the bridge — the
// abstraction, the bpatcher around it, or a bare [v8].
function hostBox() {
	if (isStandalone()) return null;
	let box = jsthis.box;
	while (box.patcher.parentpatcher) box = box.patcher.box;
	return box;
}

// A closed patch is forgotten at once: reading `valid` of a freed object again
// and again can print "bad object" every time (Max 9.2).
function forgetClosed() {
	if (!alive(pinned)) pinned = null;
	if (!alive(lastFocused)) lastFocused = null;
	if (!alive(createdTarget)) createdTarget = null;
	openPatches = openPatches.filter(alive);
}

// Standalone mode only: which remembered patch to use (no patcher access).
function pickEntry() {
	if (!isStandalone()) return null;
	forgetClosed();
	return pinned || lastFocused || createdTarget;
}

// Standalone mode only: the patches select_patch can choose from — those seen
// in Max's window list, and the one the bridge opened since: the list is only
// read while Max is in front.
function knownPatches() {
	forgetClosed();
	const listed = !createdTarget || openPatches.some((e) => e.title === createdTarget.title);
	return listed ? openPatches : [...openPatches, createdTarget];
}

function pickTarget(allowCreate) {
	const own = ownTop();
	if (!isStandalone()) return own;
	const e = pickEntry();
	if (e) return e.p;
	if (!allowCreate) return null;
	// A new Patcher has no window on screen, and `wind.visible = 1` gives it none
	// while Max is in the background. The `front` message does, and Max stays in
	// the background — but it takes effect later and opens the window at Max's
	// own size, so the size is set once the window is there (Max 9.2).
	const p = new Patcher();
	p.wind.title = "assistant work";
	p.message("front");
	const place = new Task(() => {
		if (!p.wind.visible) return;
		p.wind.location = [80, 80, 780, 620]; // left, top, right, bottom
		place.cancel();
	});
	place.interval = 50;
	place.repeat(20);
	createdTarget = remember(p);
	createdTarget.title = "assistant work";
	post("bridge: opened a new patcher for the assistant\n");
	return p;
}

// After an edit the target is known to be alive: re-pick the sentinel of its
// entries, since the edit may have deleted it (else the patch would look
// closed) or the patch may have been empty until now.
function refreshEntries(target) {
	const { title, sentinel } = remember(target);
	for (const e of [pinned, lastFocused, createdTarget, ...openPatches]) {
		if (e?.title === title) e.sentinel = sentinel;
	}
}

// ---------- stable ids + snapshot -------------------------------------------
//
// Objects without a varname get `obj-<n>` ids that live as long as the object
// and are never reused, so deleting one object can't re-point another id.

let registry = []; // [{ obj, id }] — objects of the current level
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

// A [p name] box: its patcher belongs to the patch. Abstractions and bpatchers
// that load a file are "jpatcher" boxes too, but their patcher has a filepath
// (verified in Max 9.2).
function isSubpatcher(obj) {
	return obj.maxclass === "jpatcher" && obj.subpatcher()?.filepath === "";
}

// ---------- location inside the target ---------------------------------------
//
// Commands act on one level of the target patch: the patch itself, or the
// subpatcher `location` leads to. The steps are records, not Maxobjs: reading
// even `valid` of a box that was deleted prints "bad object" (Max 9.2), so
// every command finds the boxes again among the live objects.

let location = []; // [{ varname, maxclass, rect, name }] — subpatcher boxes entered, outermost first
let located = ""; // title of the patch `location` and the ids belong to

function leaveTo(title) {
	located = title;
	location = [];
	clearIds();
}

function followLocation(target) {
	let level = target;
	for (const step of location) {
		const box = listObjects(level).find((obj) => sameObj(obj, step));
		if (!box || !isSubpatcher(box)) return null;
		level = box.subpatcher();
		step.name = level.name;
	}
	return level;
}

// The patcher to act on. null: the subpatcher we were in is gone — deleted, or
// the target is another patch now — and we are back at the top level.
function currentLevel(target) {
	const title = remember(target).title;
	const level = title === located ? followLocation(target) : null;
	if (level) return level;
	const lost = location.length > 0;
	leaveTo(title);
	return lost ? null : target;
}

const LOST_LEVEL =
	"The subpatcher you were in is gone (deleted, or another patch is the target now). You are at the top level: read the patch again.";

// For commands that need the level to still be the one the caller saw.
function sameLevel(target) {
	const level = currentLevel(target);
	return level ? { ok: true, level } : { ok: false, error: LOST_LEVEL };
}

// level: a patcher currentLevel() returned.
function snapshot(level) {
	const objs = listObjects(level);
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
		subpatcher: isSubpatcher(obj),
	}));
	const connections = [];
	objs.forEach((obj, i) => {
		for (const c of obj.patchcords?.outputs || []) {
			const to = idOf(c.dstobject);
			if (to) connections.push({ from: ids[i], outlet: c.srcoutlet, to, inlet: c.dstinlet });
		}
	});
	return { patch: located, path: location.map((step) => step.name), boxes, connections };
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

// ---------- Max console ------------------------------------------------------
//
// A [console] has one outlet per part of a console line (console.maxref.xml:
// Object Name, Message, Message Type). In Max 9.2 they fire right to left —
// type, text, name — and the text outlet stays silent for an empty line. The
// abstraction holds type and text in a [join] and sends one message per line
// when the name arrives: `console_line <type> <name> <text>`. <text> is one
// symbol ([tosymbol]), or the type again when the line had no text. The
// reference does not say which type numbers mean "error": a second
// [console @showonlyerrors 1] sends them as `console_error_type <type>`.
//
// A line whose Object Name is `v8` never arrives: [route v8 …] keeps that name
// from the [join], so the line is never sent. A message this [v8] cannot take
// (the script does not compile, a handler is missing or throws) makes Max
// print a `v8` error line; delivered, that line would print the next one,
// without end. So the guard is in the patch, not here, and nothing a [v8]
// prints — this script's own post() included — is in the log.
// Console text reaches no object as a message it could act on: the [route]s
// take out the words [tosymbol] and [join] understand (`bang`, `separator`;
// `bang`, `set`, `triggers` as names), which costs those lines or their text.

const CONSOLE_LIMIT = 500;
const consoleLog = []; // [{ seq, type, source, text }], oldest first
const errorTypes = new Set();
let consoleSeq = 0;

function console_line(type, source, text) {
	consoleLog.push({ seq: ++consoleSeq, type, source: String(source), text: typeof text === "string" ? text : "" });
	if (consoleLog.length > CONSOLE_LIMIT) consoleLog.shift();
}

function console_error_type(type) {
	errorTypes.add(type);
}

function cordSources(box) {
	return (box.patchcords?.inputs || []).map((c) => c.srcobject);
}

// The objects of one class that feed this [v8], through any number of boxes:
// none when it is used without the abstraction.
function taps(maxclass) {
	const upstream = [];
	const visit = (box) => {
		for (const src of cordSources(box)) {
			if (upstream.some((seen) => sameObj(seen, src))) continue;
			upstream.push(src);
			visit(src);
		}
	};
	visit(jsthis.box);
	return upstream.filter((obj) => obj.maxclass === maxclass);
}

// ---------- audio -------------------------------------------------------------
//
// The abstraction meters channels 1 and 2 of the audio driver's output
// ([adoutput~]) and tells this script (Max 9.2):
//  [dspstate~] → `audio_sr <Hz>`, `audio_dsp <0|1>` whenever audio turns on
//    or off (about 0.1 s after `; dsp start` / `; dsp stop`), and some time
//    after a bang — never before `message("bang")` returns. So the last
//    report is kept, and asked for once when the script loads.
//  [peakamp~] → `audio_peak <channel> <peak since its last report>` and
//  [average~ RMS_WINDOW rms] → [snapshot~] → `audio_rms <channel> <RMS of the
//    last `int` samples>` answer a bang before `message("bang")` returns.
// A command cannot wait: the HTTP server of [v8] drops a request that is not
// answered in the turn that read it. So a measurement is two measure_audio
// commands: each reads the meters and starts the next reading, and a reading
// counts when its RMS window is over and audio stayed on.

const MEASURE_SECONDS = { min: 0.2, max: 5 };
const RMS_WINDOW = 480000; // samples [average~] holds: 5 s up to 96 kHz, less above
const silence = () => [
	{ peak: 0, rms: 0 },
	{ peak: 0, rms: 0 },
];
let audioOn = false;
let sampleRate = 0;
let levels = silence();
let reading = null; // { at, seconds }: when the last measure_audio started a reading, and its RMS window

function audio_dsp(on) {
	audioOn = on === 1;
	reading = null;
}

function audio_sr(hz) {
	sampleRate = hz;
}

function audio_peak(channel, value) {
	levels[channel - 1].peak = value;
}

function audio_rms(channel, value) {
	levels[channel - 1].rms = value;
}

function bang(objs) {
	for (const obj of objs) obj.message("bang");
}

// Asks [dspstate~] for its report. Max calls this when the abstraction has
// loaded — only then are the meters connected; a reloaded script calls it itself.
function loadbang() {
	bang(taps("dspstate~"));
}
loadbang();

const audio = {
	measure_audio(cmd) {
		const peaks = taps("peakamp~");
		const metering = peaks.length > 0;
		levels = silence();
		if (!audioOn) return { ok: true, metering, dsp: false, seconds: 0, channels: levels };
		bang([...peaks, ...taps("snapshot~")]);
		const at = Date.now();
		const read = reading && at - reading.at >= reading.seconds * 1000 ? reading : null;
		const asked = Math.min(Math.max(cmd.seconds, MEASURE_SECONDS.min), MEASURE_SECONDS.max);
		const samples = Math.min(Math.round(asked * sampleRate), RMS_WINDOW);
		for (const average of taps("average~")) average.message("int", samples);
		reading = { at, seconds: samples / sampleRate };
		return { ok: true, metering, dsp: true, seconds: read ? read.seconds : 0, channels: read ? levels : silence() };
	},

	get_audio() {
		return { ok: true, metering: taps("peakamp~").length > 0, dsp: audioOn };
	},

	set_audio(cmd) {
		messnamed("dsp", cmd.on ? "start" : "stop");
		return { ok: true };
	},
};

const NO_PATCH = "No patch window found besides the assistant. A new one will be opened on the first edit.";

// Embedded: the one patch the bridge can edit.
function listPatches() {
	if (!isStandalone()) return [{ title: remember(ownTop()).title, target: true }];
	const target = pickEntry();
	return knownPatches().map((e) => ({ title: e.title, target: !!target && e.title === target.title }));
}

const queries = {
	get_context() {
		const target = pickTarget(false);
		if (target) return { ok: true, context: snapshot(currentLevel(target) || target), note: null };
		return { ok: true, context: { patch: "", path: [], boxes: [], connections: [] }, note: NO_PATCH };
	},

	list_patches() {
		return { ok: true, patches: listPatches() };
	},

	get_console(cmd) {
		// A cursor ahead of the log was issued before a script reload: start over.
		const after = cmd.after > consoleSeq ? 0 : cmd.after;
		const entries = consoleLog
			.filter((e) => e.seq > after)
			.map((e) => ({ seq: e.seq, kind: errorTypes.has(e.type) ? "error" : "message", source: e.source, text: e.text }));
		return { ok: true, entries, next: consoleSeq, capturing: taps("console").length > 0 };
	},
};

// Navigation chooses where mutations go — the patch, and the level inside it —
// and never opens a patch.
const navigation = {
	select_patch(cmd) {
		if (!isStandalone())
			return { ok: false, error: "The bridge lives in the patch it edits: there is no other patch to select." };
		if (cmd.title === null) pinned = null;
		else {
			const titled = knownPatches().filter((e) => e.title === cmd.title);
			if (titled.length !== 1) {
				const titles = listPatches().map((p) => `"${p.title}"`);
				return {
					ok: false,
					error: `${titled.length ? "More than one" : "No"} open patch is titled "${cmd.title}". Open patches: ${titles.join(", ") || "none"}`,
				};
			}
			pinned = titled[0];
		}
		leaveTo(""); // a chosen patch starts at its top level
		reportTarget(true);
		return { ok: true, patches: listPatches() };
	},

	open_subpatcher(cmd) {
		const target = pickTarget(false);
		if (!target) return { ok: false, error: NO_PATCH };
		const at = sameLevel(target);
		if (!at.ok) return at;
		const box = resolveById(at.level, cmd.id);
		if (!box) return { ok: false, error: `object not found: ${cmd.id}` };
		if (!isSubpatcher(box)) {
			return {
				ok: false,
				error: `${cmd.id} is not a subpatcher: only [p name] boxes can be opened, not abstractions or bpatchers that load a file`,
			};
		}
		location.push({ varname: box.varname, maxclass: box.maxclass, rect: box.rect, name: "" });
		clearIds();
		return { ok: true, context: snapshot(followLocation(target)) };
	},

	close_subpatcher() {
		const target = pickTarget(false);
		if (!target) return { ok: false, error: NO_PATCH };
		const at = sameLevel(target);
		if (!at.ok) return at;
		if (location.length === 0) return { ok: false, error: "already at the top level" };
		location.pop();
		clearIds();
		return { ok: true, context: snapshot(followLocation(target)) };
	},
};

// Mutations run against the current level of the target (opened if needed); a
// successful one is answered with a fresh snapshot (added in execute).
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
		const failed = { objects: [], connections: [] };
		for (const spec of cmd.objects) {
			const r = createOne(target, spec);
			if (r.ok) {
				created[spec.name] = r.obj;
				objects.push({ name: spec.name, id: r.id });
			} else {
				failed.objects.push({ name: spec.name, error: r.error });
			}
		}
		const resolve = (ref) => created[ref] || resolveById(target, ref);
		let connected = 0;
		for (const c of cmd.connections) {
			const src = resolve(c.from);
			const dst = resolve(c.to);
			const error =
				src && dst ? connectObjs(target, src, c.outlet, dst, c.inlet) : `object not found: ${src ? c.to : c.from}`;
			if (error) failed.connections.push({ from: c.from, outlet: c.outlet, to: c.to, inlet: c.inlet, error });
			else connected++;
		}
		return { ok: true, objects, connected, failed }; // partial success: see `failed`
	},
};

function reply(payload) {
	outlet(0, "bridgeResult", JSON.stringify(payload));
}

// Runs one command; both transports go through here.
function execute(cmd) {
	try {
		const direct = queries[cmd.type] || navigation[cmd.type] || audio[cmd.type];
		if (direct) return direct(cmd);
		const mutation = mutations[cmd.type];
		if (!mutation) return { ok: false, error: `unknown command: ${cmd.type}` };
		const target = pickTarget(true);
		const at = sameLevel(target);
		if (!at.ok) return at;
		const result = mutation(cmd, at.level);
		refreshEntries(target);
		return result.ok ? { ...result, context: snapshot(at.level) } : result;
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
// With the `http` argument the script serves the same endpoint [node.script] used to:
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

// <package>/javascript/max_assistant.bridge.js → <package>
function projectRoot() {
	const f = new File("max_assistant.bridge.js", "read");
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
	leaveTo("");
	for (const k of Object.keys(knownText)) delete knownText[k];
}

// Stop the tracker when [v8] reloads or the patch closes.
function notifydeleted() {
	focusTracker.cancel();
	stopOwnHttp();
	shared.hosts = (shared.hosts || []).filter((host) => host !== ownHost);
}

// Top-level functions don't always reach Max's dispatch table in v8.
globalThis.audio_dsp = audio_dsp;
globalThis.audio_peak = audio_peak;
globalThis.audio_rms = audio_rms;
globalThis.audio_sr = audio_sr;
globalThis.command = command;
globalThis.console_error_type = console_error_type;
globalThis.console_line = console_line;
globalThis.loadbang = loadbang;
globalThis.notifydeleted = notifydeleted;
globalThis.reset = reset;
globalThis.pin = pin;
globalThis.report = report;
globalThis.unpin = unpin;
