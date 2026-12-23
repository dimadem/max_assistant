(() => {
  var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
    get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
  }) : x)(function(x) {
    if (typeof require !== "undefined")
      return require.apply(this, arguments);
    throw Error('Dynamic require of "' + x + '" is not supported');
  });

  // src/shared/bridge-contract.ts
  var BRIDGE_VERSION = 44;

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

  // src/bridge/taps.ts
  function taps(maxclass) {
    const upstream = new Set;
    const visit = (box) => {
      for (const { srcobject } of box.patchcords.inputs) {
        if (upstream.has(srcobject))
          continue;
        upstream.add(srcobject);
        visit(srcobject);
      }
    };
    visit(globalThis.box);
    return [...upstream].filter((obj) => obj.maxclass === maxclass);
  }
  function needTaps(maxclass, cannot) {
    const objs = taps(maxclass);
    if (objs.length > 0)
      return { ok: true, objs };
    return {
      ok: false,
      error: `This bridge can't ${cannot}: it is a bare [v8 max_assistant.bridge.js]. Use the [max_assistant.bridge] abstraction instead (Extras > Max Assistant Bridge, or [max_assistant.bridge] in the patch).`
    };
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
  var needMeters = () => needTaps("peakamp~", "measure audio or switch it");
  function askAudioState() {
    bang(taps("dspstate~"));
  }
  var audioCommands = {
    measure_audio(cmd) {
      const peaks = needMeters();
      if (!peaks.ok)
        return peaks;
      levels = silence();
      if (!audioOn)
        return { ok: true, dsp: false, seconds: 0, channels: levels };
      bang([...peaks.objs, ...taps("snapshot~")]);
      const at = Date.now();
      const read = reading && isOver(reading, at) ? reading : null;
      const samples = windowSamples(cmd.seconds, sampleRate);
      for (const average of taps("average~"))
        average.message("int", samples);
      reading = { at, seconds: samples / sampleRate };
      return { ok: true, dsp: true, seconds: read ? read.seconds : 0, channels: read ? levels : silence() };
    },
    get_audio() {
      const meters = needMeters();
      return meters.ok ? { ok: true, dsp: audioOn } : meters;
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
      const tap = needTaps("console", "read the Max console");
      return tap.ok ? { ok: true, ...log.read(cmd.after) } : tap;
    }
  };

  // src/bridge/open-patch.ts
  function cleanTitle(title) {
    return title.replace(/\s*\((unlocked|presentation|locked)\)\s*$/i, "");
  }
  function read(p) {
    return { p, title: cleanTitle(p.wind.title || p.name), path: p.filepath || null };
  }
  function identityOf({ title, path }) {
    return { title, path };
  }
  function label({ title, path }) {
    return `"${title}" (${path ?? "never saved"})`;
  }
  function isOpen(p) {
    return typeof p.filepath === "string";
  }
  function isSame(chosen, open) {
    return chosen.p === open.p || chosen.path !== null && chosen.path === open.path;
  }

  // src/bridge/shared.ts
  var BRIDGE_ID = `${Date.now()}-${Math.random()}`;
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
  var otherHosts = () => (shared.hosts ?? []).filter((host) => host.bridge !== BRIDGE_ID);
  function registerHost() {
    shared.hosts = [...otherHosts(), { bridge: BRIDGE_ID, ...identityOf(read(ownTop())) }];
  }
  function leaveHosts() {
    shared.hosts = otherHosts();
  }
  function isHost({ p, title, path }) {
    return p === ownTop() || otherHosts().some((host) => host.path === path && (path !== null || host.title === title));
  }

  // src/bridge/box.ts
  function fits(box, record) {
    if (record.varname)
      return box.varname === record.varname;
    return box.maxclass === record.maxclass && box.inside === record.inside && box.rect.every((edge, i) => edge === record.rect[i]);
  }
  function xywh(r) {
    const round = (n) => Math.round(n * 100) / 100;
    const h = r[3] - r[1];
    return [round(r[0]), round(r[1]), round(r[2] - r[0]), round(h > 0 ? h : 22)];
  }

  // src/bridge/layout.ts
  var COL = 150;
  var ROW = 50;
  var MARGIN = 40;
  function originBelow(rects) {
    if (rects.length === 0)
      return { x: MARGIN, y: MARGIN };
    const left = Math.min(...rects.map(([x]) => x));
    const bottom = Math.max(...rects.map(([, y, , height]) => y + height));
    return { x: Math.max(left, MARGIN), y: bottom + MARGIN };
  }
  function layout(objects, cords, origin) {
    const depth = new Map;
    for (const { name } of objects)
      if (name !== null)
        depth.set(name, 0);
    const local = cords.filter(({ from, to }) => depth.has(from) && depth.has(to) && from !== to);
    for (let pass = 0;pass < objects.length; pass++) {
      let changed = false;
      for (const { from, to } of local) {
        const d = (depth.get(from) ?? 0) + 1;
        if (d > (depth.get(to) ?? 0) && d < objects.length) {
          depth.set(to, d);
          changed = true;
        }
      }
      if (!changed)
        break;
    }
    const inRow = new Map;
    return objects.map((object) => {
      const row = (object.name === null ? null : depth.get(object.name)) ?? 0;
      const col = inRow.get(row) ?? 0;
      inRow.set(row, col + 1);
      return { ...object, x: object.x ?? origin.x + col * COL, y: object.y ?? origin.y + row * ROW };
    });
  }

  // src/bridge/location.ts
  var seen = null;
  var location = [];
  function listObjects(patcher) {
    const skip = hostBox();
    const objs = [];
    patcher.apply((obj) => {
      if (obj !== skip)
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
  function startAt(patch) {
    seen = patch ?? seen;
    location = [];
  }
  function goAlong(target) {
    if (location.length === 0)
      seen = target;
  }
  function recordOf(box) {
    const { varname, maxclass, rect } = box;
    return { varname, maxclass, rect, inside: subpatcherOf(box)?.name ?? "" };
  }
  function stepInto(box, among) {
    return { box, among: new Set(among), record: recordOf(box) };
  }
  function findStep(step, boxes) {
    if (boxes.includes(step.box))
      return step.box;
    if (boxes.some((box) => step.among.has(box)))
      return null;
    const [found, ...others] = boxes.filter((box) => fits(recordOf(box), step.record));
    return found && others.length === 0 ? found : null;
  }
  function follow(target) {
    let patcher = target;
    const steps = [];
    for (const step of location) {
      const boxes = listObjects(patcher);
      const box = findStep(step, boxes);
      const inside = box && subpatcherOf(box);
      if (!inside)
        return null;
      steps.push(stepInto(box, boxes));
      patcher = inside;
    }
    location = steps;
    return patcher;
  }
  function currentLevel(target) {
    const last = seen;
    seen = target;
    const moved = last !== null && !isSame(last, target);
    const patcher = moved ? null : follow(target.p);
    if (patcher)
      return { ok: true, patcher, patch: target, level: location.map(({ record }) => record.inside) };
    location = [];
    const why = moved ? `The user went to another patch, and nothing was done: you were in ${label(last)}, edits go to ${label(target)} now, at its top level. Read that patch before you edit it, or choose the other one with select_patch.` : `The subpatcher you were in is gone (deleted, or not in the file Max read again), and nothing was done. You are at the top level of ${label(target)} now: read the patch again.`;
    return { ok: false, error: why };
  }
  function enter(box, { patcher }) {
    location.push(stepInto(box, listObjects(patcher)));
  }
  function leave() {
    return location.pop() !== undefined;
  }

  // src/bridge/ids.ts
  var given = new Map;
  var count = 0;
  function identify(boxes) {
    const names = new Set(boxes.map((box) => box.varname));
    const unnamed = boxes.filter((box) => !box.varname);
    const free = () => {
      do
        count++;
      while (names.has(`obj-${count}`));
      return `obj-${count}`;
    };
    given = new Map(unnamed.map((box) => {
      const id = given.get(box);
      return [box, id && !names.has(id) ? id : free()];
    }));
    return new Map(boxes.map((box) => [box, given.get(box) ?? box.varname]));
  }

  // src/bridge/snapshot.ts
  var written = new Map;
  function rememberText(obj, text) {
    written.set(obj, text);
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
  function snapshot({ patcher, patch, level }) {
    const ids = identify(listObjects(patcher));
    const boxes = [...ids].map(([obj, id]) => ({
      id,
      maxclass: obj.maxclass,
      text: boxText(obj) || (written.get(obj) ?? ""),
      rect: xywh(obj.rect),
      inlets: null,
      outlets: null,
      selected: isSelected(obj),
      subpatcher: isSubpatcher(obj)
    }));
    const connections = [];
    for (const [obj, from] of ids) {
      for (const { srcoutlet, dstobject, dstinlet } of obj.patchcords.outputs) {
        const to = ids.get(dstobject);
        if (to)
          connections.push({ from, outlet: srcoutlet, to, inlet: dstinlet });
      }
    }
    return { patch: identityOf(patch), level, boxes, connections };
  }
  function objectsById(patcher) {
    return new Map([...identify(listObjects(patcher))].map(([obj, id]) => [id, obj]));
  }
  function notFound(id) {
    const hint = /^obj-\d+$/.test(id) ? " (the ids may be new: read the patch again)" : "";
    return `object not found: ${id}${hint}`;
  }
  function uniqueName(patcher, base) {
    const clean = base.replace(/[^A-Za-z0-9_]/g, "_");
    let name = clean;
    for (let i = 2;patcher.getnamed(name); i++)
      name = `${clean}_${i}`;
    return name;
  }

  // src/bridge/target.ts
  var locked = null;
  var focused = null;
  var windows = [];
  var opening = new Set;
  var NO_TARGET = "No patch is chosen: click its window in Max, choose an open one with select_patch, or open a file with open_patch.";
  function noneChosen(open) {
    const titles = open.map(({ title }) => `"${title}"`).join(", ");
    return `No patch is chosen, and nothing was done. Open patches: ${titles}. Choose one with select_patch, or ask the user to click its window in Max.`;
  }
  function notOpen(patch) {
    const { path } = patch;
    const why = path !== null && opening.has(path) ? "Max was asked to open it, and most likely shows its window when the user is back at Max: ask the user to go there, do not repeat open_patch" : "it was closed, or Max could not open it. Open it with open_patch";
    return `Edits go to the patch ${label(patch)}, but it is not open: ${why}. No other patch is used instead: choose one with select_patch, or follow the window the user goes to, select_patch with null.`;
  }
  function forget(closed) {
    windows = windows.filter(({ p }) => p !== closed);
    for (const chosen of [locked, focused])
      if (chosen?.p === closed)
        chosen.p = null;
  }
  function stillOpen() {
    for (const { p } of windows)
      if (!isOpen(p))
        forget(p);
    return windows.map(({ p }) => p);
  }
  function openPatches() {
    const front = max.frontpatcher;
    const passed = new Set;
    for (const from of front ? [front] : [ownTop(), ...stillOpen()]) {
      for (let w = from.wind;w && !passed.has(w.assoc); w = w.next)
        passed.add(w.assoc);
    }
    const topLevels = [...passed].filter((p) => !p.box);
    windows = topLevels.map(read).filter((patch) => !isHost(patch));
    for (const path of opening)
      if (front || windows.some((patch) => patch.path === path))
        opening.delete(path);
    return windows;
  }
  var focusTracker = new Task(() => {
    try {
      registerHost();
      const front = max.frontpatcher;
      if (!front || !isStandalone())
        return;
      openPatches();
      const top = read(topLevel(front));
      if (!isHost(top))
        focused = top;
    } catch {}
  });
  function trackFocus() {
    focusTracker.interval = 150;
    focusTracker.repeat();
  }
  function stopTracking() {
    focusTracker.cancel();
  }
  function current(chosen) {
    if (chosen.p && !isOpen(chosen.p))
      forget(chosen.p);
    if (!chosen.p && chosen.path !== null) {
      const [again, ...others] = openPatches().filter((patch) => patch.path === chosen.path);
      if (again && !others.length)
        chosen.p = again.p;
    }
    if (!chosen.p)
      return null;
    const now = read(chosen.p);
    Object.assign(chosen, now);
    return now;
  }
  function lock(patch) {
    locked = patch && { ...patch };
    if (!patch && focused && !current(focused))
      focused = null;
  }
  function lockTo(file) {
    const { path } = file;
    locked = { ...file, p: null };
    const asked = opening.has(path);
    opening.add(path);
    return !asked;
  }
  function findTarget() {
    if (!isStandalone())
      return { ok: true, target: read(ownTop()) };
    const chosen = locked ?? focused;
    if (!chosen) {
      const open = openPatches();
      return open.length ? { ok: false, error: noneChosen(open) } : { ok: true, target: null };
    }
    const target = current(chosen);
    return target ? { ok: true, target } : { ok: false, error: notOpen(chosen) };
  }
  function needTarget() {
    const found = findTarget();
    if (!found.ok)
      return found;
    return found.target ? { ok: true, target: found.target } : { ok: false, error: NO_TARGET };
  }
  function listPatches() {
    const found = findTarget();
    const target = found.ok ? found.target : null;
    const patches = isStandalone() ? openPatches() : [read(ownTop())];
    return patches.map((patch) => ({ ...identityOf(patch), target: patch.p === target?.p }));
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
    const target = { ...read(p), title: "assistant work" };
    focused = { ...target };
    windows.push(target);
    post(`bridge: opened a new patcher for the assistant
`);
    return target;
  }
  function closeTarget(target) {
    locked = { ...target };
    forget(target.p);
    target.p.message("wclose");
  }

  // src/bridge/editing.ts
  function newBox(patcher, { box, text }, x, y) {
    if (box === "object")
      return patcher.newdefault(x, y, text);
    if (!text.startsWith("@"))
      return patcher.newdefault(x, y, box, "@text", text);
    const obj = patcher.newdefault(x, y, box);
    const words = text.match(/[,;]|[^\s,;]+/g) ?? [];
    obj.message("set", ...words.map((word) => Number.isFinite(Number(word)) ? Number(word) : word));
    return obj;
  }
  function isBogus(obj) {
    return !obj.maxclass || obj.maxclass === "jbogus";
  }
  function createBox(patcher, spec) {
    const isObject = spec.box === "object";
    if (isObject && !spec.text)
      return { ok: false, error: "empty text" };
    let obj;
    try {
      obj = newBox(patcher, spec, spec.x, spec.y);
    } catch (e) {
      return { ok: false, error: `newdefault failed: ${e}` };
    }
    if (isBogus(obj)) {
      try {
        patcher.remove(obj);
      } catch {}
      if (!isObject)
        return { ok: false, error: `could not create a ${spec.box} box` };
      const [name] = spec.text.split(/\s/);
      return { ok: false, error: `"${name}" is not a Max object — use search_objects to find the right name` };
    }
    const id = uniqueName(patcher, spec.name || (isObject ? "mcp" : spec.box));
    obj.varname = id;
    if (!isObject)
      rememberText(obj, spec.text);
    return { ok: true, id, obj };
  }
  function hasCord(src, outlet, dst, inlet) {
    return src.patchcords.outputs.some((c) => c.srcoutlet === outlet && c.dstinlet === inlet && c.dstobject === dst);
  }
  function connect(patcher, objects, { from, outlet, to, inlet }) {
    const src = objects.get(from);
    if (!src)
      return { ok: false, error: `source ${notFound(from)}` };
    const dst = objects.get(to);
    if (!dst)
      return { ok: false, error: `destination ${notFound(to)}` };
    if (typeof outlet !== "number" || outlet < 0)
      return { ok: false, error: `invalid outlet ${outlet}` };
    if (typeof inlet !== "number" || inlet < 0)
      return { ok: false, error: `invalid inlet ${inlet}` };
    if (hasCord(src, outlet, dst, inlet))
      return { ok: true, made: false };
    try {
      patcher.connect(src, outlet, dst, inlet);
    } catch (e) {
      return { ok: false, error: `connect failed: ${e}` };
    }
    if (hasCord(src, outlet, dst, inlet))
      return { ok: true, made: true };
    return {
      ok: false,
      error: `Max refused the cord (outlet ${outlet} or inlet ${inlet} doesn't exist, or a signal outlet → control-only inlet). Check ports with get_object_docs.`
    };
  }
  function createObjects(cmd, patcher) {
    const origin = originBelow(listObjects(patcher).map((obj) => xywh(obj.rect)));
    const created = new Map;
    const objects = [];
    const failed = { objects: [], connections: [] };
    for (const spec of layout(cmd.objects, cmd.connections, origin)) {
      const { name } = spec;
      const box = createBox(patcher, spec);
      if (name !== null)
        created.set(name, box.ok ? box.obj : null);
      if (box.ok)
        objects.push({ name, id: box.id });
      else
        failed.objects.push({ name, error: box.error });
    }
    const ends = new Map([...objectsById(patcher), ...created]);
    let connected = 0;
    let made = 0;
    for (const cord of cmd.connections) {
      const end = connect(patcher, ends, cord);
      if (!end.ok)
        failed.connections.push({ ...cord, error: end.error });
      else {
        connected++;
        if (end.made)
          made++;
      }
    }
    return { ok: true, changed: objects.length + made > 0, result: { objects, connected, failed } };
  }
  function connectObjects(cmd, patcher) {
    const cord = connect(patcher, objectsById(patcher), cmd);
    return cord.ok ? { ok: true, changed: cord.made, result: {} } : cord;
  }
  function disconnectObjects(cmd, patcher) {
    const objects = objectsById(patcher);
    const src = objects.get(cmd.from);
    const dst = objects.get(cmd.to);
    if (!src || !dst)
      return { ok: false, error: notFound(src ? cmd.to : cmd.from) };
    if (!hasCord(src, cmd.outlet, dst, cmd.inlet)) {
      return { ok: false, error: `no patchcord ${cmd.from}:${cmd.outlet} → ${cmd.to}:${cmd.inlet}` };
    }
    patcher.disconnect(src, cmd.outlet, dst, cmd.inlet);
    return { ok: true, changed: true, result: {} };
  }
  function deleteObject(cmd, patcher) {
    const obj = objectsById(patcher).get(cmd.id);
    if (!obj)
      return { ok: false, error: notFound(cmd.id) };
    patcher.remove(obj);
    return { ok: true, changed: true, result: {} };
  }
  function onCurrentLevel(edit) {
    return (cmd) => {
      const found = findTarget();
      if (!found.ok)
        return found;
      let { target } = found;
      if (!target) {
        target = openTarget();
        startAt(target);
      }
      const at = currentLevel(target);
      if (!at.ok)
        return at;
      const edited = edit(cmd, at.patcher);
      if (!edited.ok)
        return edited;
      if (edited.changed)
        target.p.message("dirty");
      return { ok: true, ...edited.result, context: snapshot(at) };
    };
  }
  var editingCommands = {
    create_objects: onCurrentLevel(createObjects),
    connect_objects: onCurrentLevel(connectObjects),
    disconnect_objects: onCurrentLevel(disconnectObjects),
    delete_object: onCurrentLevel(deleteObject)
  };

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
      return level.wind.dirty !== 0;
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
    visit(top, top.filepath ?? "", false);
    const [itself, ...patchers] = [...files].map(([path, unsaved]) => ({ path, unsaved }));
    return { unsaved: itself?.unsaved ?? true, patchers, scripts };
  }

  // src/bridge/files.ts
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
      const found = needTarget();
      if (!found.ok)
        return found;
      const { target } = found;
      const { unsaved, patchers, scripts } = contentsOf(target.p, listObjects);
      return {
        ok: true,
        patch: { ...identityOf(target), unsaved },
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
      const file = { p: null, title: nameOf(cmd.path).replace(/\.maxpat$/, ""), path: cmd.path };
      const asked = lockTo(file);
      startAt(file);
      if (asked)
        messnamed("max", "openfile", `max_assistant_${Date.now()}`, cmd.path);
      return { ok: true, asked };
    },
    save_patch() {
      const found = needTarget();
      if (!found.ok)
        return found;
      const { title, path, p } = found.target;
      if (!path)
        return {
          ok: false,
          error: "This patch was never saved: Max would ask where to put it. Ask the user to save it once (File > Save)."
        };
      const { unsaved } = contentsOf(p, listObjects);
      if (unsaved)
        p.message("write");
      return { ok: true, patch: { title, path }, asked: unsaved };
    },
    close_patch() {
      const found = needTarget();
      if (!found.ok)
        return found;
      if (!isStandalone())
        return {
          ok: false,
          error: "The bridge lives in this patch and would close with it. Ask the user to close and open the patch by hand."
        };
      const { title, path, p } = found.target;
      if (!path)
        return { ok: false, error: "This patch was never saved: there is no file to open it from again." };
      const { unsaved, patchers } = contentsOf(p, listObjects);
      const modified = [{ path, unsaved }, ...patchers].filter((file) => file.unsaved).map((file) => nameOf(file.path));
      if (modified.length)
        return {
          ok: false,
          error: `Max has unsaved changes that closing would lose: ${modified.join(", ")} (paths: get_project_files, \`unsaved: true\`). They may be edits, or only Max's mark on a patcher whose node.script or v8 file changed on disk: Max does not tell which. Ask the user. save_patch saves the patch itself; a file inside it the user saves in Max.`
        };
      startAt(found.target);
      closeTarget(found.target);
      return { ok: true, patch: { title, path } };
    }
  };

  // src/bridge/navigation.ts
  var NO_PATCH = { patch: null, level: [], boxes: [], connections: [] };
  var NO_PATCH_NOTE = "No patch window found besides the assistant. A new one will be opened on the first edit.";
  var navigationCommands = {
    get_context() {
      const found = findTarget();
      if (!found.ok)
        return found;
      if (!found.target)
        return { ok: true, context: NO_PATCH, note: NO_PATCH_NOTE };
      goAlong(found.target);
      const shown = show(found.target);
      return shown.ok ? { ...shown, note: null } : shown;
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
        const [chosen, ...others] = openPatches().filter((patch) => path === null ? patch.title === title : patch.path === path);
        if (!chosen || others.length) {
          const titles = listPatches().map((p) => `"${p.title}"`);
          return {
            ok: false,
            error: `${chosen ? "More than one" : "No"} open patch is ${path === null ? `titled "${title}"` : `the file "${path}"`}. Open patches: ${titles.join(", ") || "none"}`
          };
        }
        lock(chosen);
      }
      const found = findTarget();
      startAt(found.ok ? found.target : null);
      return { ok: true, patches: listPatches() };
    },
    open_subpatcher(cmd) {
      const found = needTarget();
      if (!found.ok)
        return found;
      const at = currentLevel(found.target);
      if (!at.ok)
        return at;
      const box = objectsById(at.patcher).get(cmd.id);
      if (!box)
        return { ok: false, error: notFound(cmd.id) };
      if (!isSubpatcher(box)) {
        return {
          ok: false,
          error: `${cmd.id} is not a subpatcher: only [p name] boxes can be opened, not abstractions or bpatchers that load a file`
        };
      }
      enter(box, at);
      return show(found.target);
    },
    close_subpatcher() {
      const found = needTarget();
      if (!found.ok)
        return found;
      const at = currentLevel(found.target);
      if (!at.ok)
        return at;
      if (!leave())
        return { ok: false, error: "already at the top level" };
      return show(found.target);
    }
  };
  function show(target) {
    const at = currentLevel(target);
    return at.ok ? { ok: true, context: snapshot(at) } : at;
  }

  // src/bridge/scripts.ts
  function boxesOf(target, wanted) {
    const { scripts } = contentsOf(target, listObjects);
    const found = scripts.filter(({ file, patcher }) => wanted.some((ref) => ref.file === file && ref.patcher === patcher));
    return {
      node: found.filter(({ box }) => box.maxclass === NODE).map(({ box }) => box),
      compiled: found.filter(({ box }) => box.maxclass !== NODE)
    };
  }
  var scriptCommands = {
    get_script_state(cmd) {
      const found = needTarget();
      if (!found.ok)
        return found;
      const { node } = boxesOf(found.target.p, cmd.scripts);
      return { ok: true, boxes: node.length, running: node.filter((box) => box.getattr("running") === 1).length };
    },
    control_script(cmd) {
      const found = needTarget();
      if (!found.ok)
        return found;
      const { node } = boxesOf(found.target.p, cmd.scripts);
      for (const box of node)
        box.message("script", cmd.action, ...cmd.action === "start" ? atomsOf(box.getattr("args")) : []);
      return { ok: true, boxes: node.length };
    },
    compile_script(cmd) {
      const found = needTarget();
      if (!found.ok)
        return found;
      const { compiled } = boxesOf(found.target.p, cmd.scripts);
      for (const { box, file } of compiled) {
        box.message("compile", cmd.path);
        if (scriptFile(box) !== file)
          box.setattr("filename", file);
      }
      return { ok: true, boxes: compiled.length };
    }
  };

  // src/bridge/commands.ts
  var commands = {
    ...navigationCommands,
    ...fileCommands,
    ...scriptCommands,
    ...consoleCommands,
    ...audioCommands,
    ...editingCommands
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
    if (!token)
      return { status: 403, error: "no .bridge-token in the package folder: the MCP server makes it" };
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
  var started = false;
  var own = null;
  function packageFile(name) {
    const f = new File("max_assistant.bridge.js", "read");
    const folder = f.foldername;
    f.close();
    return `${folder.replace(/\/+$/, "").replace(/\/[^/]+$/, "")}/${name}`;
  }
  function readText(path) {
    const f = new File(path, "read");
    if (!f.isopen)
      return null;
    const text = f.readstring(64);
    f.close();
    return text;
  }
  function writeText(path, text) {
    const f = new File(path, "write");
    if (!f.isopen) {
      post(`bridge: could not write ${path}
`);
      return;
    }
    f.eof = 0;
    f.writestring(text);
    f.close();
  }
  var infoPath = () => packageFile(".bridge.json");
  function messageOf(e) {
    return e instanceof Error && e.message || String(e);
  }
  function handleHttp(req, res) {
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const token = readText(packageFile(".bridge-token"));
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
    const server = http.createServer(handleHttp);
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
        shared.server = server;
        shared.serving = BRIDGE_ID;
        const info = { port, version: BRIDGE_VERSION };
        own = { server, info: JSON.stringify(info) };
        writeText(infoPath(), own.info);
        post(`bridge: HTTP on 127.0.0.1:${port}
`);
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
    if (started)
      return;
    started = true;
    closeServer(shared.server ?? null);
    shared.server = null;
    shared.serving = null;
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
  function stopHttp() {
    if (!own)
      return;
    closeServer(own.server);
    if (shared.serving === BRIDGE_ID) {
      shared.server = null;
      shared.serving = null;
      if (readText(infoPath()) === own.info)
        writeText(infoPath(), "null");
    }
    own = null;
  }

  // src/bridge/bridge.ts
  globalThis.autowatch = 1;
  globalThis.inlets = 1;
  globalThis.outlets = 0;
  post(`max_assistant.bridge v${BRIDGE_VERSION} loaded
`);
  function loadbang() {
    askAudioState();
    if (globalThis.patcher.parentpatcher)
      startHttp();
  }
  trackFocus();
  loadbang();
  function notifydeleted() {
    stopTracking();
    stopHttp();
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
