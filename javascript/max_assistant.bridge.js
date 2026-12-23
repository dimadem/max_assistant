(() => {
  var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
    get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
  }) : x)(function(x) {
    if (typeof require !== "undefined")
      return require.apply(this, arguments);
    throw Error('Dynamic require of "' + x + '" is not supported');
  });

  // src/bridge/audio-window.ts
  var MEASURE_SECONDS = { min: 0.2, max: 5 };
  var RMS_WINDOW = 480000;
  function windowSamples(seconds, sampleRate) {
    const asked = Math.min(Math.max(seconds, MEASURE_SECONDS.min), MEASURE_SECONDS.max);
    return Math.min(Math.round(asked * sampleRate), RMS_WINDOW);
  }
  function isOver(reading, at) {
    return at - reading.at >= reading.seconds * 1000;
  }

  // src/bridge/box.ts
  function rectEquals(a, b) {
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
  }
  function sameObj(a, b) {
    if (!a || !b)
      return false;
    if (a === b)
      return true;
    if (a.varname && a.varname === b.varname)
      return true;
    return a.maxclass === b.maxclass && rectEquals(a.rect, b.rect);
  }
  function xywh(r) {
    const round = (n) => Math.round(n * 100) / 100;
    const h = r[3] - r[1];
    return [round(r[0]), round(r[1]), round(r[2] - r[0]), round(h > 0 ? h : 22)];
  }

  // src/bridge/taps.ts
  function cordSources(box) {
    return box.patchcords.inputs.map((c) => c.srcobject);
  }
  function taps(maxclass) {
    const upstream = [];
    const visit = (box) => {
      for (const src of cordSources(box)) {
        if (upstream.some((seen) => sameObj(seen, src)))
          continue;
        upstream.push(src);
        visit(src);
      }
    };
    visit(globalThis.box);
    return upstream.filter((obj) => obj.maxclass === maxclass);
  }

  // src/bridge/audio.ts
  var silence = () => [
    { peak: 0, rms: 0 },
    { peak: 0, rms: 0 }
  ];
  var audioOn = false;
  var sampleRate = 0;
  var levels = silence();
  var reading = null;
  function audio_dsp(on) {
    audioOn = on === 1;
    reading = null;
  }
  function audio_sr(hz) {
    sampleRate = hz;
  }
  function audio_peak(channel, value) {
    const level = levels[channel - 1];
    if (level)
      level.peak = value;
  }
  function audio_rms(channel, value) {
    const level = levels[channel - 1];
    if (level)
      level.rms = value;
  }
  function bang(objs) {
    for (const obj of objs)
      obj.message("bang");
  }
  function loadbang() {
    bang(taps("dspstate~"));
  }
  var audioCommands = {
    measure_audio(cmd) {
      const peaks = taps("peakamp~");
      const metering = peaks.length > 0;
      levels = silence();
      if (!audioOn)
        return { ok: true, metering, dsp: false, seconds: 0, channels: levels };
      bang([...peaks, ...taps("snapshot~")]);
      const at = Date.now();
      const read = reading && isOver(reading, at) ? reading : null;
      const samples = windowSamples(cmd.seconds, sampleRate);
      for (const average of taps("average~"))
        average.message("int", samples);
      reading = { at, seconds: samples / sampleRate };
      return { ok: true, metering, dsp: true, seconds: read ? read.seconds : 0, channels: read ? levels : silence() };
    },
    get_audio() {
      return { ok: true, metering: taps("peakamp~").length > 0, dsp: audioOn };
    },
    set_audio(cmd) {
      messnamed("dsp", cmd.on ? "start" : "stop");
      return { ok: true };
    }
  };

  // src/bridge/console-log.ts
  function createConsoleLog(limit) {
    const lines = [];
    const errorTypes = new Set;
    let seq = 0;
    return {
      line(type, source, text) {
        lines.push({ seq: ++seq, type, source: String(source), text: typeof text === "string" ? text : "" });
        if (lines.length > limit)
          lines.shift();
      },
      errorType(type) {
        errorTypes.add(type);
      },
      read(after) {
        const from = after > seq ? 0 : after;
        const entries = lines.filter((line) => line.seq > from).map((line) => ({
          seq: line.seq,
          kind: errorTypes.has(line.type) ? "error" : "message",
          source: line.source,
          text: line.text
        }));
        return { entries, next: seq };
      }
    };
  }

  // src/bridge/console.ts
  var log = createConsoleLog(500);
  function console_line(type, source, text) {
    log.line(type, source, text);
  }
  function console_error_type(type) {
    log.errorType(type);
  }
  var consoleCommands = {
    get_console(cmd) {
      return { ok: true, ...log.read(cmd.after), capturing: taps("console").length > 0 };
    }
  };

  // src/bridge/entry.ts
  function cleanTitle(title) {
    return title.replace(/\s*\((unlocked|presentation|locked)\)\s*$/i, "");
  }
  function remember(p) {
    let sentinel = null;
    let title = "";
    let path = "";
    try {
      const first = p.firstobject;
      if (first?.valid)
        sentinel = first;
      title = cleanTitle(p.wind.title || p.name);
      path = p.filepath;
    } catch {}
    return { p, title, path, sentinel };
  }
  function safeValid(obj) {
    try {
      return obj.valid === 1;
    } catch {
      return false;
    }
  }
  function alive(e) {
    return !!e && (e.sentinel ? safeValid(e.sentinel) : true);
  }
  function samePatcher(a, b) {
    if (a === b)
      return true;
    try {
      return a.wind.title === b.wind.title && a.filepath === b.filepath;
    } catch {
      return false;
    }
  }

  // src/bridge/shared.ts
  var shared = new Global("max_assistant_bridge");

  // src/bridge/host.ts
  var STANDALONE = jsarguments.indexOf("standalone") > 0;
  function topLevel(p) {
    let cur = p;
    while (cur.box)
      cur = cur.box.patcher;
    return cur;
  }
  function ownTop() {
    return topLevel(globalThis.patcher);
  }
  function isStandalone() {
    const host = globalThis.patcher.parentpatcher;
    return STANDALONE && !!host && !host.parentpatcher;
  }
  function hostBox() {
    if (isStandalone())
      return null;
    let box = globalThis.box;
    while (box.patcher.parentpatcher && box.patcher.box)
      box = box.patcher.box;
    return box;
  }
  var ownHost = null;
  function bridgeHosts() {
    let hosts = shared.hosts ?? [];
    if (!ownHost) {
      ownHost = { ...remember(ownTop()), sentinel: globalThis.box };
      hosts = [...hosts, ownHost];
    }
    hosts = hosts.filter(alive);
    shared.hosts = hosts;
    return hosts;
  }
  function isHost(p, hosts) {
    return hosts.some((host) => samePatcher(p, host.p));
  }
  function leaveHosts() {
    shared.hosts = (shared.hosts ?? []).filter((host) => host !== ownHost);
  }

  // src/bridge/contents.ts
  var NODE = "node.script";
  var FILE_IN_TEXT = ["js", "v8", NODE];
  var FILE_IN_ATTRIBUTE = ["jsui", "v8ui"];
  function firstArgument(boxtext) {
    const [, quoted, plain] = /^\s*\S+\s+(?:"((?:\\.|[^"\\])*)"|((?:\\.|[^\s\\])+))/.exec(boxtext) ?? [];
    if (plain?.startsWith("@"))
      return null;
    return (quoted ?? plain ?? "").replace(/\\(.)/g, "$1") || null;
  }
  function scriptFile(box) {
    if (FILE_IN_TEXT.includes(box.maxclass))
      return firstArgument(box.boxtext);
    if (!FILE_IN_ATTRIBUTE.includes(box.maxclass))
      return null;
    const file = box.getattr("filename");
    return typeof file === "string" && file ? file : null;
  }
  function atomsOf(value) {
    const values = Array.isArray(value) ? value : [value];
    return values.filter((v) => typeof v === "number" || typeof v === "string" && v !== "");
  }
  function isUnsaved(level) {
    try {
      const { dirty } = level.wind;
      return dirty !== 0 && dirty !== false;
    } catch {
      return true;
    }
  }
  function contentsOf(top, boxesOf) {
    const files = new Map;
    const scripts = [];
    const visit = (level, path, repeated) => {
      files.set(path, files.get(path) === true || isUnsaved(level));
      for (const box of boxesOf(level)) {
        const file = scriptFile(box);
        if (file)
          scripts.push({ box, file, patcher: path || null, repeated });
        const inside = box.subpatcher();
        if (!inside)
          continue;
        const own = inside.filepath;
        if (own)
          visit(inside, own, repeated || files.has(own));
        else
          visit(inside, path, repeated);
      }
    };
    visit(top, top.filepath, false);
    const [itself, ...patchers] = [...files].map(([path, unsaved]) => ({ path, unsaved }));
    return { unsaved: itself?.unsaved ?? true, patchers, scripts };
  }

  // src/bridge/ids.ts
  var registry = [];
  var nextObjId = 1;
  function clearIds() {
    registry = [];
    nextObjId = 1;
  }
  function idFor(obj) {
    if (obj.varname)
      return obj.varname;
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
  function pruneIds(objs) {
    registry = registry.filter((r) => safeValid(r.obj) && objs.some((o) => sameObj(o, r.obj)));
  }
  function registered(id) {
    return registry.find((r) => r.id === id)?.obj ?? null;
  }

  // src/bridge/open-patches.ts
  function samePatch(a, b) {
    return a.path === b.path && (a.path !== "" || a.title === b.title);
  }
  function withSeen(known, seen) {
    const unseen = [...known];
    for (const patch of seen) {
      const at = unseen.findIndex((other) => samePatch(other, patch));
      if (at >= 0)
        unseen.splice(at, 1);
    }
    return [...unseen, ...seen];
  }

  // src/bridge/location.ts
  var location = [];
  var located = null;
  function listObjects(level) {
    const skip = hostBox();
    const objs = [];
    level.apply((obj) => {
      if (!sameObj(obj, skip))
        objs.push(obj);
      return true;
    });
    return objs;
  }
  function subpatcherOf(obj) {
    if (obj.maxclass !== "jpatcher")
      return null;
    const inside = obj.subpatcher();
    return inside?.filepath === "" ? inside : null;
  }
  function isSubpatcher(obj) {
    return subpatcherOf(obj) !== null;
  }
  function where() {
    return { patch: located?.title ?? "", path: location.map((step) => step.name) };
  }
  function leaveTo(patch) {
    located = patch;
    location = [];
    clearIds();
  }
  function followLocation(target) {
    let level = target;
    for (const step of location) {
      const box = listObjects(level).find((obj) => sameObj(obj, step));
      const inside = box ? subpatcherOf(box) : null;
      if (!inside)
        return null;
      level = inside;
      step.name = level.name;
    }
    return level;
  }
  function currentLevel(target) {
    const { title, path } = remember(target);
    const level = located && samePatch(located, { title, path }) ? followLocation(target) : null;
    if (level) {
      located = { title, path };
      return level;
    }
    const lost = location.length > 0;
    leaveTo({ title, path });
    return lost ? null : target;
  }
  var LOST_LEVEL = {
    ok: false,
    error: "The subpatcher you were in is gone (deleted, or another patch is the target now). You are at the top level: read the patch again."
  };
  function sameLevel(target) {
    const level = currentLevel(target);
    return level ? { ok: true, level } : LOST_LEVEL;
  }
  function enter(box) {
    location.push({ varname: box.varname, maxclass: box.maxclass, rect: box.rect, name: "" });
    clearIds();
  }
  function leave() {
    if (location.length === 0)
      return false;
    location.pop();
    clearIds();
    return true;
  }

  // src/bridge/snapshot.ts
  var knownText = new Map;
  function rememberText(varname, text) {
    knownText.set(varname, text);
  }
  function forgetTexts() {
    knownText.clear();
  }
  function isSelected(obj) {
    try {
      return obj.selected === 1;
    } catch {
      return false;
    }
  }
  function boxText(obj) {
    try {
      return obj.boxtext || "";
    } catch {
      return "";
    }
  }
  function identify(level) {
    const objs = listObjects(level);
    pruneIds(objs);
    return objs.map((obj) => ({ obj, id: idFor(obj) }));
  }
  function snapshot(level) {
    const listed = identify(level);
    const idOf = (o) => listed.find(({ obj }) => sameObj(obj, o))?.id ?? null;
    const boxes = listed.map(({ obj, id }) => ({
      id,
      maxclass: obj.maxclass,
      text: boxText(obj) || (knownText.get(obj.varname) ?? ""),
      rect: xywh(obj.rect),
      inlets: null,
      outlets: null,
      selected: isSelected(obj),
      subpatcher: isSubpatcher(obj)
    }));
    const connections = [];
    for (const { obj, id } of listed) {
      for (const c of obj.patchcords.outputs) {
        const to = idOf(c.dstobject);
        if (to)
          connections.push({ from: id, outlet: c.srcoutlet, to, inlet: c.dstinlet });
      }
    }
    return { ...where(), boxes, connections };
  }
  function resolveById(level, id) {
    if (!id)
      return null;
    let obj = level.getnamed(id);
    if (!obj?.maxclass) {
      identify(level);
      obj = registered(id);
    }
    if (!obj?.maxclass)
      return null;
    return sameObj(obj, hostBox()) ? null : obj;
  }
  function nameInUse(level, name) {
    return !!level.getnamed(name)?.maxclass;
  }
  function uniqueName(level, base) {
    const clean = base.replace(/[^A-Za-z0-9_]/g, "_");
    if (!nameInUse(level, clean))
      return clean;
    for (let i = 2;i < 1e4; i++) {
      const n = `${clean}_${i}`;
      if (!nameInUse(level, n))
        return n;
    }
    return `${clean}_${Date.now()}`;
  }

  // src/bridge/target.ts
  var createdTarget = null;
  var lastFocused = null;
  var pinned = null;
  var openPatches = [];
  var behind = [];
  function patchWindows(wind, hosts) {
    const entries = [];
    for (let w = wind;w; w = w.next) {
      const p = w.assoc;
      if (!p.box && !isHost(p, hosts))
        entries.push(remember(p));
    }
    return entries;
  }
  function readWindows() {
    const hosts = bridgeHosts();
    const front = max.frontpatcher;
    const known = front ? [] : openPatches.filter((e) => e.sentinel !== null || !behind.includes(e));
    const seen = patchWindows(front ? front.wind : ownTop().wind, hosts);
    behind = front ? [] : seen;
    openPatches = withSeen(known, seen);
  }
  function listed(e) {
    return e && (e.sentinel || openPatches.some((open) => samePatch(open, e))) ? e : null;
  }
  var focusTracker = new Task(() => {
    try {
      const hosts = bridgeHosts();
      const front = max.frontpatcher;
      if (front) {
        const top = topLevel(front);
        if (!isHost(top, hosts))
          lastFocused = remember(top);
        readWindows();
        pinned = listed(pinned);
        lastFocused = listed(lastFocused);
      }
      if (isStandalone())
        forgetClosed();
    } catch {}
  });
  function trackFocus() {
    focusTracker.interval = 150;
    focusTracker.repeat();
  }
  function stopTracking() {
    focusTracker.cancel();
  }
  function lock(entry) {
    pinned = entry;
  }
  function forgetClosed() {
    if (!alive(pinned))
      pinned = null;
    if (!alive(lastFocused))
      lastFocused = null;
    if (!alive(createdTarget))
      createdTarget = null;
    openPatches = openPatches.filter(alive);
  }
  function pickEntry() {
    if (!isStandalone())
      return null;
    forgetClosed();
    return pinned || lastFocused || createdTarget;
  }
  function knownPatches() {
    forgetClosed();
    try {
      readWindows();
    } catch {}
    const created = createdTarget;
    return !created || openPatches.some((e) => samePatch(e, created)) ? openPatches : [...openPatches, created];
  }
  function listPatches() {
    const target = isStandalone() ? pickEntry() : remember(ownTop());
    const patches = isStandalone() ? knownPatches() : [remember(ownTop())];
    return patches.map((e) => ({ title: e.title, path: e.path || null, target: !!target && samePatch(e, target) }));
  }
  function pickTarget() {
    if (!isStandalone())
      return ownTop();
    const e = pickEntry();
    return e ? e.p : null;
  }
  function openTarget() {
    const p = new Patcher;
    p.wind.title = "assistant work";
    p.message("front");
    const place = new Task(() => {
      if (!p.wind.visible)
        return;
      p.wind.location = [80, 80, 780, 620];
      place.cancel();
    });
    place.interval = 50;
    place.repeat(20);
    createdTarget = { ...remember(p), title: "assistant work" };
    post(`bridge: opened a new patcher for the assistant
`);
    return p;
  }
  function targetToEdit() {
    return pickTarget() ?? openTarget();
  }
  function refreshEntries(target) {
    const edited = remember(target);
    for (const e of [pinned, lastFocused, createdTarget, ...openPatches]) {
      if (e && samePatch(e, edited))
        e.sentinel = edited.sentinel;
    }
  }
  function closeTarget(target) {
    const closing = remember(target);
    const others = (e) => e && !samePatch(e, closing) ? e : null;
    pinned = others(pinned);
    lastFocused = others(lastFocused);
    createdTarget = others(createdTarget);
    openPatches = openPatches.filter(others);
    if (closing.sentinel)
      openPatches.push(closing);
    target.message("wclose");
  }

  // src/bridge/files.ts
  var NO_TARGET = "No patch is chosen: click its window in Max, choose an open one with select_patch, or open a file with open_patch.";
  var nameOf = (path) => path.split("/").pop() ?? path;
  function findFile(name) {
    const f = new File(name, "read");
    if (!f.isopen)
      return null;
    const folder = f.foldername;
    f.close();
    return `${folder.replace(/\/+$/, "")}/${nameOf(name)}`;
  }
  var fileCommands = {
    get_files() {
      const target = pickTarget();
      if (!target)
        return { ok: false, error: NO_TARGET };
      const { title, path } = remember(target);
      const { unsaved, patchers, scripts } = contentsOf(target, listObjects);
      return {
        ok: true,
        patch: { title, path: path || null, unsaved },
        patchers,
        scripts: scripts.filter((script) => !script.repeated).map(({ box, file, patcher }) => ({
          object: box.maxclass,
          file,
          patcher,
          found: findFile(file),
          running: box.maxclass === NODE ? box.getattr("running") === 1 : null
        }))
      };
    },
    open_patch(cmd) {
      if (!isStandalone())
        return {
          ok: false,
          error: "The bridge lives in the patch it edits: it can't work on another one. Open it in Max by hand."
        };
      messnamed("max", "openfile", `max_assistant_${Date.now()}`, cmd.path);
      return { ok: true };
    },
    save_patch() {
      const target = pickTarget();
      if (!target)
        return { ok: false, error: NO_TARGET };
      const path = target.filepath;
      if (!path)
        return {
          ok: false,
          error: "This patch was never saved: Max would ask where to put it. Ask the user to save it once (File > Save)."
        };
      const { unsaved } = contentsOf(target, listObjects);
      if (unsaved)
        target.message("write");
      return { ok: true, path, asked: unsaved };
    },
    close_patch() {
      const target = pickTarget();
      if (!target)
        return { ok: false, error: NO_TARGET };
      if (!isStandalone())
        return {
          ok: false,
          error: "The bridge lives in this patch and would close with it. Ask the user to close and open the patch by hand."
        };
      const path = target.filepath;
      if (!path)
        return { ok: false, error: "This patch was never saved: there is no file to open it from again." };
      const { unsaved, patchers } = contentsOf(target, listObjects);
      const modified = [{ path, unsaved }, ...patchers].filter((file) => file.unsaved).map((file) => nameOf(file.path));
      if (modified.length)
        return {
          ok: false,
          error: `Edits in Max that are not saved would be lost: ${modified.join(", ")} (paths: get_project_files, \`unsaved: true\`). save_patch saves the patch itself, overwriting its file; a file inside it the user saves or closes in Max. Ask the user which version to keep.`
        };
      leaveTo(null);
      forgetTexts();
      closeTarget(target);
      return { ok: true, path };
    }
  };

  // src/bridge/mutations.ts
  function isBogus(obj) {
    return !obj.maxclass || obj.maxclass === "jbogus";
  }
  function createOne(level, spec, varname, name) {
    const atoms = spec.atoms;
    const isObject = spec.box !== "message" && spec.box !== "comment";
    if (isObject && atoms.length === 0)
      return { ok: false, error: "empty text" };
    if (varname && nameInUse(level, varname)) {
      return { ok: false, error: `varname collision: ${varname}` };
    }
    const args = isObject ? atoms : [spec.box];
    let obj;
    try {
      obj = level.newdefault(spec.x, spec.y, ...args);
    } catch (e) {
      return { ok: false, error: `newdefault failed: ${e}` };
    }
    if (isBogus(obj)) {
      if (!isObject)
        return { ok: false, error: `could not create a ${spec.box} box` };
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
    if (!isObject)
      rememberText(id, spec.text);
    return { ok: true, id, obj, maxclass: obj.maxclass };
  }
  function hasCord(src, outlet, dst, inlet) {
    return src.patchcords.outputs.some((c) => c.srcoutlet === outlet && c.dstinlet === inlet && sameObj(c.dstobject, dst));
  }
  function connectObjs(level, src, outlet, dst, inlet) {
    if (typeof outlet !== "number" || outlet < 0)
      return `invalid outlet ${outlet}`;
    if (typeof inlet !== "number" || inlet < 0)
      return `invalid inlet ${inlet}`;
    if (hasCord(src, outlet, dst, inlet))
      return null;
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
  function resolveCord(level, cord) {
    const src = resolveById(level, cord.from);
    if (!src)
      return { ok: false, error: `source object not found: ${cord.from}` };
    const dst = resolveById(level, cord.to);
    if (!dst)
      return { ok: false, error: `destination object not found: ${cord.to}` };
    return { ok: true, src, dst };
  }
  function createObject(cmd, level) {
    const r = createOne(level, cmd, cmd.varname, null);
    return r.ok ? { ok: true, id: r.id, maxclass: r.maxclass } : r;
  }
  function connectObjects(cmd, level) {
    const cord = resolveCord(level, cmd);
    if (!cord.ok)
      return cord;
    const error = connectObjs(level, cord.src, cmd.outlet, cord.dst, cmd.inlet);
    return error ? { ok: false, error } : { ok: true };
  }
  function disconnectObjects(cmd, level) {
    const cord = resolveCord(level, cmd);
    if (!cord.ok)
      return cord;
    if (!hasCord(cord.src, cmd.outlet, cord.dst, cmd.inlet)) {
      return { ok: false, error: `no patchcord ${cmd.from}:${cmd.outlet} → ${cmd.to}:${cmd.inlet}` };
    }
    level.disconnect(cord.src, cmd.outlet, cord.dst, cmd.inlet);
    return { ok: true };
  }
  function deleteObject(cmd, level) {
    const obj = resolveById(level, cmd.id);
    if (!obj)
      return { ok: false, error: `object not found: ${cmd.id}` };
    level.remove(obj);
    return { ok: true };
  }
  function createFragment(cmd, level) {
    const created = new Map;
    const objects = [];
    const failed = { objects: [], connections: [] };
    for (const spec of cmd.objects) {
      const r = createOne(level, spec, null, spec.name);
      if (r.ok) {
        created.set(spec.name, r.obj);
        objects.push({ name: spec.name, id: r.id });
      } else {
        failed.objects.push({ name: spec.name, error: r.error });
      }
    }
    const resolve = (ref) => created.get(ref) || resolveById(level, ref);
    let connected = 0;
    for (const c of cmd.connections) {
      const src = resolve(c.from);
      const dst = resolve(c.to);
      const error = src && dst ? connectObjs(level, src, c.outlet, dst, c.inlet) : `object not found: ${src ? c.to : c.from}`;
      if (error)
        failed.connections.push({ from: c.from, outlet: c.outlet, to: c.to, inlet: c.inlet, error });
      else
        connected++;
    }
    return { ok: true, objects, connected, failed };
  }
  function mutation(edit) {
    return (cmd) => {
      const target = targetToEdit();
      const at = sameLevel(target);
      if (!at.ok)
        return at;
      const result = edit(cmd, at.level);
      refreshEntries(target);
      if (!result.ok)
        return result;
      target.message("dirty");
      return { ...result, context: snapshot(at.level) };
    };
  }
  var mutations = {
    create_object: mutation(createObject),
    connect_objects: mutation(connectObjects),
    disconnect_objects: mutation(disconnectObjects),
    delete_object: mutation(deleteObject),
    create_fragment: mutation(createFragment)
  };

  // src/shared/patch.ts
  var EMPTY_PATCH = { patch: "", path: [], boxes: [], connections: [] };

  // src/bridge/navigation.ts
  var NO_PATCH = "No patch window found besides the assistant. A new one will be opened on the first edit.";
  var navigation = {
    get_context() {
      const target = pickTarget();
      if (target)
        return { ok: true, context: snapshot(currentLevel(target) || target), note: null };
      return { ok: true, context: EMPTY_PATCH, note: NO_PATCH };
    },
    list_patches() {
      return { ok: true, patches: listPatches() };
    },
    select_patch(cmd) {
      if (!isStandalone())
        return { ok: false, error: "The bridge lives in the patch it edits: there is no other patch to select." };
      const { title, path } = cmd;
      if (title === null && path === null)
        lock(null);
      else {
        const [chosen, ...others] = knownPatches().filter((e) => path === null ? e.title === title : e.path === path);
        if (!chosen || others.length) {
          const titles = listPatches().map((p) => `"${p.title}"`);
          return {
            ok: false,
            error: `${chosen ? "More than one" : "No"} open patch is ${path === null ? `titled "${title}"` : `the file "${path}"`}. Open patches: ${titles.join(", ") || "none"}`
          };
        }
        lock(chosen);
      }
      leaveTo(null);
      return { ok: true, patches: listPatches() };
    },
    open_subpatcher(cmd) {
      const target = pickTarget();
      if (!target)
        return { ok: false, error: NO_PATCH };
      const at = sameLevel(target);
      if (!at.ok)
        return at;
      const box = resolveById(at.level, cmd.id);
      if (!box)
        return { ok: false, error: `object not found: ${cmd.id}` };
      if (!isSubpatcher(box)) {
        return {
          ok: false,
          error: `${cmd.id} is not a subpatcher: only [p name] boxes can be opened, not abstractions or bpatchers that load a file`
        };
      }
      enter(box);
      return arrive(target);
    },
    close_subpatcher() {
      const target = pickTarget();
      if (!target)
        return { ok: false, error: NO_PATCH };
      const at = sameLevel(target);
      if (!at.ok)
        return at;
      if (!leave())
        return { ok: false, error: "already at the top level" };
      return arrive(target);
    }
  };
  function arrive(target) {
    const at = sameLevel(target);
    return at.ok ? { ok: true, context: snapshot(at.level) } : at;
  }

  // src/bridge/scripts.ts
  function boxesOf(target, wanted) {
    const boxes = contentsOf(target, listObjects).scripts.filter(({ file, patcher }) => wanted.some((ref) => ref.file === file && ref.patcher === patcher)).map(({ box }) => box);
    return {
      node: boxes.filter((box) => box.maxclass === NODE),
      compiled: boxes.filter((box) => box.maxclass !== NODE)
    };
  }
  var scriptCommands = {
    get_running(cmd) {
      const target = pickTarget();
      if (!target)
        return { ok: false, error: NO_TARGET };
      const { node } = boxesOf(target, cmd.scripts);
      return { ok: true, boxes: node.length, running: node.filter((box) => box.getattr("running") === 1).length };
    },
    control_script(cmd) {
      const target = pickTarget();
      if (!target)
        return { ok: false, error: NO_TARGET };
      const { node, compiled } = boxesOf(target, cmd.scripts);
      if (cmd.action === "compile") {
        for (const box of compiled)
          box.message("compile");
        return { ok: true, boxes: compiled.length };
      }
      for (const box of node)
        box.message("script", cmd.action, ...cmd.action === "start" ? atomsOf(box.getattr("args")) : []);
      return { ok: true, boxes: node.length };
    }
  };

  // src/bridge/commands.ts
  var commands = {
    ...navigation,
    ...fileCommands,
    ...scriptCommands,
    ...consoleCommands,
    ...audioCommands,
    ...mutations
  };
  function isCommand(type) {
    return Object.hasOwn(commands, type);
  }
  function run(type, params) {
    return commands[type](params);
  }
  function execute(type, params) {
    if (!isCommand(type))
      return { ok: false, error: `unknown command: ${type}` };
    try {
      return run(type, params);
    } catch (e) {
      post(`bridge: ${type} failed: ${e}
${e instanceof Error ? e.stack ?? "" : ""}
`);
      return { ok: false, error: `bridge exception: ${e}` };
    }
  }

  // src/bridge/request.ts
  function refusal(method, url, sentToken, token) {
    if (method !== "POST" || url !== "/command")
      return { status: 404, error: "not found" };
    if (sentToken !== token)
      return { status: 403, error: "bad token" };
    return null;
  }
  function parseCommand(text) {
    let type;
    let params;
    try {
      ({ type, ...params } = JSON.parse(text) ?? {});
    } catch {
      return { ok: false, error: "invalid JSON" };
    }
    if (typeof type !== "string")
      return { ok: false, error: "missing type" };
    return { ok: true, type, params };
  }

  // src/bridge/http.ts
  var FIRST_PORT = 7474;
  var PORT_ATTEMPTS = 20;
  var ownServer = null;
  function makeToken() {
    let t = "";
    for (let i = 0;i < 4; i++)
      t += Math.floor(Math.random() * 4294967295).toString(16).padStart(8, "0");
    return t;
  }
  function projectRoot() {
    const f = new File("max_assistant.bridge.js", "read");
    const folder = f.foldername;
    f.close();
    return folder.replace(/\/+$/, "").replace(/\/[^/]+$/, "");
  }
  function writeBridgeInfo(info) {
    const path = `${projectRoot()}/.bridge.json`;
    const f = new File(path, "write");
    if (!f.isopen) {
      post(`bridge: could not write ${path}
`);
      return;
    }
    f.eof = 0;
    f.writestring(JSON.stringify(info));
    f.close();
    post(`bridge: HTTP on 127.0.0.1:${info.port}, info → ${path}
`);
  }
  function messageOf(e) {
    return e instanceof Error && e.message || String(e);
  }
  function handleHttp(req, res, token) {
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const refused = refusal(req.method, req.url, req.headers["x-bridge-token"], token);
    if (refused) {
      send(refused.status, { ok: false, error: refused.error });
      return;
    }
    return req.text().then((text) => {
      const cmd = parseCommand(text);
      if (cmd.ok)
        send(200, execute(cmd.type, cmd.params));
      else
        send(400, cmd);
    });
  }
  function listenHttp(http, port, attemptsLeft) {
    const token = makeToken();
    const server = http.createServer((req, res) => handleHttp(req, res, token));
    let settled = false;
    const retry = (why) => {
      if (settled)
        return;
      settled = true;
      closeServer(server);
      if (attemptsLeft > 1)
        listenHttp(http, port + 1, attemptsLeft - 1);
      else
        post(`bridge: HTTP server failed: ${why}
`);
    };
    server.on("error", (e) => {
      if (!server.listening)
        retry(messageOf(e));
      else
        post(`bridge: HTTP error: ${messageOf(e)}
`);
    });
    try {
      server.listen(port, "127.0.0.1", () => {
        if (settled)
          return;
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
      if (server)
        server.close();
    } catch {}
  }
  function startHttp() {
    closeServer(shared.server ?? null);
    shared.server = null;
    let http;
    try {
      http = __require("http");
    } catch (e) {
      post(`bridge: HTTP transport needs Max 9.2+ (${e})
`);
      return;
    }
    listenHttp(http, FIRST_PORT, PORT_ATTEMPTS);
  }
  function stopOwnHttp() {
    closeServer(ownServer);
    if (shared.server === ownServer)
      shared.server = null;
    ownServer = null;
  }

  // src/bridge/bridge.ts
  var VERSION = "v39";
  globalThis.autowatch = 1;
  globalThis.inlets = 1;
  globalThis.outlets = 0;
  post(`max_assistant.bridge ${VERSION} loaded
`);
  trackFocus();
  loadbang();
  if (jsarguments.indexOf("http") > 0)
    startHttp();
  function notifydeleted() {
    stopTracking();
    stopOwnHttp();
    leaveHosts();
  }
  Object.assign(globalThis, {
    audio_dsp,
    audio_peak,
    audio_rms,
    audio_sr,
    console_error_type,
    console_line,
    loadbang,
    notifydeleted
  });
})();
