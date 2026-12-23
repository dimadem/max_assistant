(() => {
  var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
    get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
  }) : x)(function(x) {
    if (typeof require !== "undefined")
      return require.apply(this, arguments);
    throw Error('Dynamic require of "' + x + '" is not supported');
  });

  // src/shared/bridge-contract.ts
  var BRIDGE_VERSION = 41;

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
  function read(p) {
    return { p, title: cleanTitle(p.wind.title || p.name), path: p.filepath ?? "", first: p.firstobject };
  }
  function isOpen(p) {
    return typeof p.filepath === "string";
  }
  function isSame(a, b) {
    if (a.first === b.first)
      return a.first !== null || a.path === b.path && a.title === b.title;
    return a.path !== "" && a.path === b.path;
  }
  function samePatcher(a, b) {
    return a === b || a.wind.title === b.wind.title && a.filepath === b.filepath;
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
    const hosts = (shared.hosts ?? []).filter(isOpen);
    if (!ownHost) {
      ownHost = ownTop();
      hosts.push(ownHost);
    }
    shared.hosts = hosts;
    return hosts;
  }
  function isHost(p, hosts) {
    return hosts.some((host) => samePatcher(p, host));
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
  function toTopLevel() {
    location = [];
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
    const level = located && isSame(located, target) ? followLocation(target.p) : null;
    located = target;
    if (level)
      return level;
    const lost = location.length > 0;
    toTopLevel();
    return lost ? null : target.p;
  }
  var LOST_LEVEL = {
    ok: false,
    error: "The subpatcher you were in is gone (deleted, not in the file Max read again, or another patch is the target now). You are at the top level: read the patch again."
  };
  function sameLevel(target) {
    const level = currentLevel(target);
    return level ? { ok: true, level } : LOST_LEVEL;
  }
  function enter(box) {
    location.push({ varname: box.varname, maxclass: box.maxclass, rect: box.rect, name: "" });
  }
  function leave() {
    if (location.length === 0)
      return false;
    location.pop();
    return true;
  }

  // src/bridge/target.ts
  var pinned = null;
  var focused = null;
  var windows = [];
  var NO_TARGET = "No patch is chosen: click its window in Max, choose an open one with select_patch, or open a file with open_patch.";
  function notOpen({ title, path }) {
    return `Edits go to the patch "${title}" (${path || "never saved"}), but it is not open: it was closed, or Max has not shown its window yet. No other patch is used instead. Open it with open_patch, choose another with select_patch, or follow the window the user goes to: select_patch with null.`;
  }
  function patchWindows(wind) {
    const hosts = bridgeHosts();
    const patches = [];
    for (let w = wind;w; w = w.next) {
      const p = w.assoc;
      if (!p.box && !isHost(p, hosts))
        patches.push(read(p));
    }
    return patches;
  }
  function forget(closed) {
    windows = windows.filter((patch) => patch.p !== closed.p && !isSame(patch, closed));
    for (const chosen of [pinned, focused])
      if (chosen && isSame(chosen, closed))
        chosen.p = null;
  }
  function openPatches() {
    const front = max.frontpatcher;
    const seen = patchWindows((front ?? ownTop()).wind);
    const isSeen = (patch) => seen.some((other) => isSame(other, patch));
    for (const patch of front ? [] : windows) {
      if (isSeen(patch))
        continue;
      if (!isOpen(patch.p))
        forget(patch);
      else if (!isSeen(read(patch.p)))
        seen.push(read(patch.p));
    }
    windows = seen;
    return windows;
  }
  var focusTracker = new Task(() => {
    try {
      const hosts = bridgeHosts();
      const front = max.frontpatcher;
      if (!front || !isStandalone())
        return;
      openPatches();
      const top = topLevel(front);
      if (!isHost(top, hosts))
        focused = read(top);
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
      forget(chosen);
    if (!chosen.p && chosen.path) {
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
    pinned = patch && { ...patch };
    if (!patch && focused && !current(focused))
      focused = null;
  }
  function lockTo(path) {
    pinned = { p: null, title: (path.split("/").pop() ?? path).replace(/\.maxpat$/, ""), path, first: null };
  }
  function findTarget() {
    if (!isStandalone())
      return { ok: true, target: read(ownTop()) };
    const chosen = pinned ?? focused;
    if (!chosen)
      return { ok: true, target: null };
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
    return patches.map((patch) => ({
      title: patch.title,
      path: patch.path || null,
      target: target !== null && isSame(patch, target)
    }));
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
    pinned = { ...target };
    forget(target);
    target.p.message("wclose");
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
      const { title, path, p } = found.target;
      const { unsaved, patchers, scripts } = contentsOf(p, listObjects);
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
      lockTo(cmd.path);
      messnamed("max", "openfile", `max_assistant_${Date.now()}`, cmd.path);
      return { ok: true };
    },
    save_patch() {
      const found = needTarget();
      if (!found.ok)
        return found;
      const { path, p } = found.target;
      if (!path)
        return {
          ok: false,
          error: "This patch was never saved: Max would ask where to put it. Ask the user to save it once (File > Save)."
        };
      const { unsaved } = contentsOf(p, listObjects);
      if (unsaved)
        p.message("write");
      return { ok: true, path, asked: unsaved };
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
      const { path, p } = found.target;
      if (!path)
        return { ok: false, error: "This patch was never saved: there is no file to open it from again." };
      const { unsaved, patchers } = contentsOf(p, listObjects);
      const modified = [{ path, unsaved }, ...patchers].filter((file) => file.unsaved).map((file) => nameOf(file.path));
      if (modified.length)
        return {
          ok: false,
          error: `Max has unsaved changes that closing would lose: ${modified.join(", ")} (paths: get_project_files, \`unsaved: true\`). They may be edits, or only Max's mark on a patcher whose node.script or v8 file changed on disk: Max does not tell which. Ask the user. save_patch saves the patch itself; a file inside it the user saves in Max.`
        };
      toTopLevel();
      closeTarget(found.target);
      return { ok: true, path };
    }
  };

  // src/bridge/ids.ts
  var given = new Map;
  var count = 0;
  function identify(objs) {
    const listed = objs.map((obj) => ({ obj, id: obj.varname || (given.get(obj) ?? `obj-${++count}`) }));
    given = new Map(listed.filter(({ obj }) => !obj.varname).map(({ obj, id }) => [obj, id]));
    return listed;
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
  function snapshot(level) {
    const listed = identify(listObjects(level));
    const idOf = (o) => listed.find(({ obj }) => sameObj(obj, o))?.id ?? null;
    const boxes = listed.map(({ obj, id }) => ({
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
    const named = level.getnamed(id);
    const obj = named?.maxclass ? named : identify(listObjects(level)).find((listed) => listed.id === id)?.obj;
    if (!obj?.maxclass)
      return null;
    return sameObj(obj, hostBox()) ? null : obj;
  }
  function notFound(id) {
    const hint = /^obj-\d+$/.test(id) ? " (the ids may be new: read the patch again)" : "";
    return `object not found: ${id}${hint}`;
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
      rememberText(level.getnamed(id) ?? obj, spec.text);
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
      return { ok: false, error: `source ${notFound(cord.from)}` };
    const dst = resolveById(level, cord.to);
    if (!dst)
      return { ok: false, error: `destination ${notFound(cord.to)}` };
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
      return { ok: false, error: notFound(cmd.id) };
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
      const error = src && dst ? connectObjs(level, src, c.outlet, dst, c.inlet) : notFound(src ? c.to : c.from);
      if (error)
        failed.connections.push({ from: c.from, outlet: c.outlet, to: c.to, inlet: c.inlet, error });
      else
        connected++;
    }
    return { ok: true, objects, connected, failed };
  }
  function mutation(edit) {
    return (cmd) => {
      const found = findTarget();
      if (!found.ok)
        return found;
      const target = found.target ?? openTarget();
      const at = sameLevel(target);
      if (!at.ok)
        return at;
      const result = edit(cmd, at.level);
      if (!result.ok)
        return result;
      target.p.message("dirty");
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
      const found = findTarget();
      if (!found.ok)
        return found;
      const { target } = found;
      if (target)
        return { ok: true, context: snapshot(currentLevel(target) ?? target.p), note: null };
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
        const [chosen, ...others] = openPatches().filter((e) => path === null ? e.title === title : e.path === path);
        if (!chosen || others.length) {
          const titles = listPatches().map((p) => `"${p.title}"`);
          return {
            ok: false,
            error: `${chosen ? "More than one" : "No"} open patch is ${path === null ? `titled "${title}"` : `the file "${path}"`}. Open patches: ${titles.join(", ") || "none"}`
          };
        }
        lock(chosen);
      }
      toTopLevel();
      return { ok: true, patches: listPatches() };
    },
    open_subpatcher(cmd) {
      const found = needTarget();
      if (!found.ok)
        return found;
      const at = sameLevel(found.target);
      if (!at.ok)
        return at;
      const box = resolveById(at.level, cmd.id);
      if (!box)
        return { ok: false, error: notFound(cmd.id) };
      if (!isSubpatcher(box)) {
        return {
          ok: false,
          error: `${cmd.id} is not a subpatcher: only [p name] boxes can be opened, not abstractions or bpatchers that load a file`
        };
      }
      enter(box);
      return arrive(found.target);
    },
    close_subpatcher() {
      const found = needTarget();
      if (!found.ok)
        return found;
      const at = sameLevel(found.target);
      if (!at.ok)
        return at;
      if (!leave())
        return { ok: false, error: "already at the top level" };
      return arrive(found.target);
    }
  };
  function arrive(target) {
    const at = sameLevel(target);
    return at.ok ? { ok: true, context: snapshot(at.level) } : at;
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
    get_running(cmd) {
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
  var ownServer = null;
  function projectRoot() {
    const f = new File("max_assistant.bridge.js", "read");
    const folder = f.foldername;
    f.close();
    return folder.replace(/\/+$/, "").replace(/\/[^/]+$/, "");
  }
  function readToken() {
    const f = new File(`${projectRoot()}/.bridge-token`, "read");
    if (!f.isopen)
      return null;
    const token = f.readstring(64);
    f.close();
    return token;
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
  function handleHttp(req, res) {
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const refused = refusal(req.method, req.url, req.headers["x-bridge-token"], readToken());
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
        ownServer = server;
        shared.server = server;
        writeBridgeInfo({ port, version: BRIDGE_VERSION });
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
  globalThis.autowatch = 1;
  globalThis.inlets = 1;
  globalThis.outlets = 0;
  post(`max_assistant.bridge v${BRIDGE_VERSION} loaded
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
