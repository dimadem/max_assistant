# Max Assistant

A Max Package that lets Claude read and build Max patches: an MCP bridge on
`[v8]` for Claude Desktop / Claude Code, and a chat panel inside Max.

## Overview

The package adds two patchers to Max's **Extras** menu:

- **Max Assistant Bridge** — one object, `[max_assistant.bridge http]`.
  It serves a local HTTP endpoint (Max 9.2's `require("http")` inside v8) and
  executes patch commands against the live patcher. This is all an external
  MCP client needs.
- **Max Assistant Chat** — a `[jweb]` chat whose `[node.script]` spawns the
  `claude` CLI. Its bridge, `[max_assistant.bridge http standalone]`, serves
  the same endpoint as the one in the Bridge patcher.

`[max_assistant.bridge]` is an abstraction (`patchers/`): the
`[v8 max_assistant.bridge.js]` script plus the Max objects it needs around it:

- the console tap — a `[console]` whose three outlets (type, text, object
  name) are held in a `[join]` and sent to the script as one message per line,
  unless the name is `v8` (`[route v8 …]`, see [Console](#console)); a second
  `[console @showonlyerrors 1]`, tapped the same way, tells which lines are
  errors;
- the audio meters — `[adoutput~]` (channels 1 and 2 of the audio driver's
  output) into a `[peakamp~]` and an `[average~ 480000 rms]` → `[snapshot~]`
  per channel, which answer only when the script bangs them, and a
  `[dspstate~]`, which reports audio on/off and the sampling rate whenever
  audio is switched.

The **MCP server**, `code/mcp-server.js`, exposes the patch-building tools to
any MCP client (the chat, Claude Desktop, Claude Code…). The rules for using
the tools are sent as MCP server `instructions`, so every client gets them.

```
 Claude Desktop / Claude Code                      Chat inside Max
        │ stdio (MCP)                                     │ stdio (MCP)
        ▼                                                 ▼
 code/mcp-server.js ──HTTP 127.0.0.1 (.bridge.json: port + token)──►
        [max_assistant.bridge http standalone]   (Bridge patcher or Chat patcher)
                                              │
                                              ▼
                                        live patcher
```

Both patchers serve the endpoint the same way: the last bridge to start
writes `.bridge.json`, so open one of the two patchers, not both.

Nothing is saved to disk and nothing polls: commands are request/response
messages, and the patch is read live (`Patcher.apply` + `Maxobj.patchcords`).
Every command is answered at once: the HTTP server of `[v8]` drops a request
that is not answered in the turn that read it (Max 9.2), so what takes time —
a measurement, waiting for audio to switch — is two commands, and the MCP
server waits in between.

### Which patch gets edited

- An Extras patcher in its own window (`[max_assistant.bridge standalone]`
  typed straight into a top-level patch): the most recently
  focused **other** patcher window. Click your patch, then the chat. With no
  other window open, the first mutation opens a new "assistant work" patcher;
  its window is shown without bringing Max to the front. A patch that hosts
  a bridge — the other Extras patcher, or a patch with an embedded bridge —
  is never a target: every bridge registers its host with the others.
  The chat header shows the target (`→ Untitled2`); **📌 pin** (or typing
  `/pin`, `/unpin`) locks it so focusing other windows doesn't change it.
  The agent does the same with `list_patches` and `select_patch` (a title
  locks, `null` follows focus again); the header and the pin button show it.
  The list is what the bridge saw the last time a patcher window of Max was in
  front, plus the patch it opened itself: `max.frontpatcher` is null while
  Max is in the background, and Max's window list can only be walked from a
  window to the back. A patch opened in the meantime is listed once Max has
  been in front; an empty patch closed in the meantime stays listed until then.
  For the same reason the bridge knows no patch at all after Max starts or
  the script reloads, until a patcher window of Max has been in front once.
- Bridge embedded in your patch — `[max_assistant.bridge http]` typed
  into it, or an Extras patcher loaded in a `bpatcher`: that patch. The box
  hosting the assistant is hidden from the agent and can't be deleted or
  connected by it. (A bare `[v8 max_assistant.bridge.js http]` is embedded
  too, but can't read the console, measure audio or switch it.)
  `select_patch` is an error here.

Inside the target the agent works on one level at a time: the patch itself,
or a subpatcher it entered with `open_subpatcher` (left with
`close_subpatcher`). Every snapshot says where that is — `path`, the
subpatcher names from the top. Only `[p name]` boxes can be entered
(`subpatcher: true`): an abstraction or a bpatcher loads a file, and editing
one instance would silently differ from the file. The location starts at the
top level again when the target becomes another patch; when the subpatcher is
deleted, or the target changes while the agent is inside, the next edit fails
once instead of landing on the wrong level.

## Features

- **Live patch context** — objects, stable ids (`varname` or `obj-<n>`),
  connections; no auto-save.
- **Choosing the patch** — `list_patches`, `select_patch`.
- **Subpatchers** — `open_subpatcher` / `close_subpatcher`; all tools then
  read and edit that level. A subpatcher is created like any object
  (`p name`); `inlet` / `outlet` objects inside become its ports.
- **Object search** — `search_objects` finds objects by what they do
  (index over all `*.maxref.xml`).
- **Reference + help lookup** — `get_object_docs`, `get_object_help`.
- **User Guide search** — `search_guide` / `read_guide` over the guide that
  ships with Max (concepts and idioms, not just single objects).
- **Message & comment boxes** — content with commas (`1 10, 0 500`) is set
  via `set` with `,`/`;` as separate atoms (verified in Max 9.2). `boxtext`
  is empty for message boxes, so the bridge remembers the text it wrote;
  hand-typed message boxes show an empty `text`.
- **Patch editing** — `create_object`, `create_patch_fragment` (many objects
  + cords in one call, auto-layout), `connect_objects`, `delete_object`.
- **Port hints** — when Max refuses a patchcord, the error carries the
  documented outlets and inlets of the two objects.
- **No code objects** — the assistant refuses to create objects that run
  code (`js`, `v8`, `node.script`, `mxj`…); see [Safety](#safety).
- **Self-checks** — every result carries `warnings`: signal feedback loops
  without a delay ("infinite recursion") and invalid (`jbogus`) objects.
- **Max console** — `get_console` returns what Max printed (errors flagged),
  so the agent sees a bad attribute or a DSP error. Not what `[v8]` objects
  print: see [Console](#console).
- **Audio check** — `measure_audio` meters what Max sends to channels 1 and 2
  of the audio output (peak, RMS, dBFS, findings: audio off / silent /
  clipping / one channel silent); `set_audio` turns Max's audio on or off.
  Level only, see [Audio](#audio) for the limits.
- **Session continuity** in the Max chat until `new chat`.

## Installation

Requires macOS, Max 9.2+ and [Bun](https://bun.sh) (build and scripts). The
MCP server itself runs under Node 22.13+ or Bun; the chat also needs the
`claude` CLI.

```bash
bun install
bun run build                 # build:bridge + build:chat + build:mcp + build:ui
bun run link:max              # symlink this repo into ~/Documents/Max 9/Packages
```

Restart Max: packages are loaded at launch. The repository *is* the package —
Max uses `extras/`, `patchers/`, `javascript/`, `code/` and
`package-info.json` and ignores the rest.

## Usage

In Max, open **Extras > Max Assistant Bridge** (for Claude Desktop / Claude
Code) or **Extras > Max Assistant Chat**. Click the patch you want edited,
then ask.

Iterating on the UI without Max:

```bash
bun run dev:ui                # http://localhost:5173 (Bun static server)
```

### Use from Claude Desktop / Claude Code

Max must be running with one of the two Extras patchers open. The bridge
writes its port and token to `.bridge.json` in the package folder; the server
reads the file named by `MAX_BRIDGE_INFO`, or `../.bridge.json` next to
`code/` when the variable is not set. The extension and the plugin both set it
to `~/Documents/Max 9/Packages/max_assistant/.bridge.json`, so they need the
package installed there (`bun run link:max`).

**Claude Desktop, as an extension.** `bun run build:mcpb` writes
`dist/max_assistant-<version>.mcpb` (an MCP Bundle: `manifest.json` + the
built server, run by Claude Desktop with Node). Install it in Claude Desktop:
Settings > Extensions > Advanced settings > Install Extension…

**Claude Desktop, by hand** —
`~/Library/Application Support/Claude/claude_desktop_config.json` (`node` or
`bun`; use an absolute path, Desktop doesn't inherit your shell PATH):

```json
{
  "mcpServers": {
    "max-msp": {
      "command": "/absolute/path/to/node",
      "args": ["/path/to/max_assistant/code/mcp-server.js"]
    }
  }
}
```

**Claude Code, as a plugin.** The repository is a plugin
(`.claude-plugin/plugin.json`: the MCP server, started with `bun`, and the
`max-patching` skill, which covers setup and "bridge is not running") and its
own marketplace (`.claude-plugin/marketplace.json`):

```bash
claude plugin marketplace add ./max_assistant          # a local clone (start a relative path with ./)
claude plugin marketplace add dimadem/max_assistant    # or the GitHub repository
claude plugin install max-assistant@max-assistant
```

Inside a session the same commands are `/plugin marketplace add …` and
`/plugin install …` (see
[Install and manage plugins](https://code.claude.com/docs/en/discover-plugins)).

**Claude Code, by hand:**

```bash
claude mcp add max-msp -- node /path/to/max_assistant/code/mcp-server.js
```

Not verified yet: installing the `.mcpb` in Claude Desktop, and the plugin in
a live Claude Code session. The bundle is built and validated by `mcpb pack`
only.

## Scripts

| Command                 | Purpose                                                     |
| ----------------------- | ----------------------------------------------------------- |
| `bun run build`         | `build:bridge && build:chat && build:mcp && build:ui`       |
| `bun run build:bridge`  | `src/bridge/bridge.ts` → `javascript/max_assistant.bridge.js` (IIFE for `[v8]`) |
| `bun run build:chat`    | `src/chat/chat.ts` → `code/max_assistant.chat.js` (node)    |
| `bun run build:mcp`     | `src/server/mcp-server.ts` → `code/mcp-server.js` (node)    |
| `bun run build:mcpb`    | `build:mcp`, then `dist/max_assistant-<version>.mcpb`       |
| `bun run build:ui`      | `src/chat/ui/app.ts` → `ui/app.js` (browser IIFE)           |
| `bun run link:max`      | symlink the repo into `~/Documents/Max 9/Packages`          |
| `bun run dev`           | run `src/chat/chat.ts` directly (no bundle)                 |
| `bun run dev:ui`        | Bun static server over `ui/`                                |
| `bun run mcp`           | start the MCP server (normally spawned by `claude`)         |
| `bun run audit`         | typecheck (both configurations) + biome check + knip + `bun outdated` |

## Tech Stack

- **Tooling**: Bun (build, tests, scripts)
- **Runtime**: the MCP server is plain Node code (`node:sqlite`, Node 22.13+)
  and runs under `node` or `bun`; the chat runs in Max's `[node.script]`
- **Packaging**: MCP Bundle for Claude Desktop (`manifest.json`,
  `@anthropic-ai/mcpb`), Claude Code plugin (`.claude-plugin/`, `skills/`)
- **Agent**: [Claude Code](https://claude.com/claude-code) CLI spawned as a subprocess
- **MCP**: `@modelcontextprotocol/server` v2 + `zod` v4
- **Max integration**: `max-api` (Node-for-Max), `[v8]`, `[jweb]`
- **UI**: vanilla TypeScript → browser IIFE, no framework

## Max ↔ jweb bridge

The chat UI is a static HTML page (`ui/index.html` + `ui/style.css` +
`ui/app.js`) loaded into a Max `[jweb]` object. `jweb` embeds Chromium
(CEF) — the page runs in a separate process with a modern V8 runtime,
full CSS, SVG, web fonts, and Chrome DevTools. The only channel between
the page and the Max patcher is the `window.max` object that Max injects
into the page.

`ui/app.js` is a **build artifact** — source is `src/chat/ui/app.ts`, bundled
to an IIFE by `bun run build:ui`. Both sides import selector constants
and text codec from `src/chat/ui-protocol.ts`, so the protocol is a single
source of truth shared between Max (Node-for-Max) and the browser page.

### The `[jweb]` object

Declared in the `.maxpat` with `rendermode` only:

```
[jweb @rendermode 1]
```

- `@rendermode` — `0` offscreen (other Max objects can layer on top),
  `1` onscreen (page always on top, slightly faster).

Everything else is delivered as a message into the inlet:

- `url <address>` — load a page (`file://`, `http://127.0.0.1:…`, or
  remote).
- `back`, `reload` — navigation.

The URL is computed from `PROJECT_ROOT` in `src/chat/chat.ts` and sent
on startup, so the path is not hardcoded anywhere:

```ts
const UI_URL = `file://${join(PROJECT_ROOT, "ui", "index.html")}`;
Max.outlet("url", UI_URL);       // → [route bridge] right outlet → [jweb]
```

`[jweb]` is included in Presentation with its own `presentation_rect`,
and the patcher has `@openinpresentation 1` so opening the patch drops
straight into the chat.

### Max → jweb (receive in the page)

Register callbacks on load:

```js
window.max.bindInlet("status", (text) => { /* one atom */ });
window.max.bindInlet("addNumbers", (a, b) => { /* named args */ });
window.max.bindInlet("printLength", (...values) => { /* variadic */ });
```

On the Max side you send a regular message into the `jweb` inlet with the
selector as the first atom — e.g. `addNumbers 3 4`. Dispatch is async.

**Atom boundary caveat.** Max passes data as atoms. Long strings with
spaces may arrive as multiple arguments (`"hello world"` → `["hello", "world"]`).
For text payloads this project wraps the body in JSON on the Max side and
reassembles on the jweb side:

```ts
// src/chat/chat.ts
Max.outlet("appendAssistant", JSON.stringify({ text: "line one\nline two" }));
```

```js
// ui/app.js
function unwrapText(args) {
  const joined = args.map(String).join(" ");
  try { return JSON.parse(joined).text; } catch { return joined; }
}
```

### jweb → Max (send from the page)

```js
window.max.outlet("prompt", "how does cycle~ work?");
window.max.outlet("clear");
window.max.outlet.apply(window.max, ["list"].concat([1, 2, 3]));
```

Anchor-tag shortcut (no JS required):

```html
<a href="maxmessage:name/arg1/arg2">send</a>
<!-- outputs: maxmessage name arg1 arg2 -->
```

**All `outlet` calls land on the Max low-priority queue.** Fine for UI
events; do not rely on `jweb` for sample-accurate or scheduler-thread
timing. Keep audio/timing logic in the patcher.

### Shared state via `Dict`

For structured payloads larger than what message atoms conveniently carry:

```js
window.max.getDict("name", (dict) => { /* plain JS object */ });
window.max.setDict("name", { a: 1, b: 2 });
```

### Protocol used in this project

| Direction   | Selector          | Payload                                  |
| ----------- | ----------------- | ---------------------------------------- |
| jweb → Max  | `prompt <text>`   | user pressed Enter                       |
| jweb → Max  | `clear`           | user clicked "new chat"                  |
| Max → jweb  | `appendAssistant` | `{"text":"…"}` — assistant reply         |
| Max → jweb  | `appendError`     | `{"text":"…"}` — error line              |
| Max → jweb  | `status`          | `{"text":"…"}` — status-bar content      |
| Max → jweb  | `busy <0\|1>`     | lock/unlock input + show progress        |
| Max → jweb  | `clearChat`       | wipe the log                             |
| Max → jweb  | `target`          | `{"text":"…"}` — patch the agent edits   |

In the patch the routing is:

```
[jweb] ──► [route prompt clear] ──► [prepend prompt] / [message clear]
                                            │
                                            ▼
                             [node.script max_assistant.chat.js]
                                            │
                                            ▼
                                   [route bridge]
            pin, unpin, reset, report │          │
                                     ▼          ▼
          [max_assistant.bridge http standalone]   [jweb]    ← everything that
                                   │                isn't "bridge"
                                   └──► target ──► [node.script]
```

### DevTools

Max **Preferences → Jweb → Remote Debugging Port = 9229**, restart Max,
then open `chrome://inspect/#devices` in Chrome and click **inspect** on
the listed page. Full DevTools — Console, breakpoints, Network,
Elements — are available against the live `jweb` page.

### Hot-reload

- `code/max_assistant.chat.js` — reloaded by `[node.script @watch 1]` on change.
- `javascript/max_assistant.bridge.js` — reloaded by `[v8]` (`autowatch: 1`)
  when `bun run build:bridge` rewrites it. The reloaded script has forgotten
  the target, the location and the ids, and knows no patch until a patcher
  window of Max has been in front. It starts a new HTTP server and writes a
  new token to `.bridge.json`.
- `patchers/max_assistant.bridge.maxpat` — Max reloads the open instances
  when the file is saved. Do not save it while Max has a window the bridge
  made itself (the "assistant work" patcher) open: Max 9.2.1 crashed once
  right after such a save, in its own toolbar code, on a freed patcher. The
  cause is not proven; close that window and turn audio off first.
- `ui/app.js` and `ui/index.html` — reloaded by sending `[reload]` into
  the `[jweb]` inlet, or by pressing Cmd-R in DevTools attached via
  port 9229.

### Docs pointer

`window.max` is documented in `reference/Max9-UserGuide-en.pdf` pp. 602-609
(Patching / Web Browser and jweb). The separate `Max9-JS-API-en.pdf`
covers `[js]` / `[v8]` / `[jsui]` — a different runtime; its `Max`
classes are not available inside `jweb`.

## Project layout

```
src/                    by where the code runs
  shared/               used by more than one program
    bridge-contract.ts  MCP ↔ [v8 max_assistant.bridge.js] command contract (params + results)
    patch.ts            PatchContext (boxes, connections by id), .maxpat → PatchContext
    package-root.ts     the package folder: nearest ancestor with package-info.json
  server/               the MCP server (Node/Bun, stdio)
    mcp-server.ts       entry: creates the server, registers the groups below
    instructions.ts     the server `instructions`: rules for using the tools
    resources.ts        max://patch/current, max://object/{name}
    prompts.ts          build_patch, explain_patch, debug_patch
    bridge-client.ts    calls the bridge (.bridge.json)
    fake-bridge.ts      test-only: the bridge endpoint with canned answers, for the tests
    patch-view.ts       the patch as the model sees it; warnings: feedback loops, jbogus objects
    max-docs.ts         Max.app doc paths: refpages, help patches, User Guide db
    object-index.ts     search index over *.maxref.xml
    guide.ts            User Guide search/read (node:sqlite, FTS4)
    tools/              the tools, one module per group
      tool.ts           annotation hints, results (`json`, `fail`)
      reading.ts        get_patch_context, get_object_connections
      navigation.ts     list_patches, select_patch, open / close_subpatcher
      docs.ts           search_objects, get_object_docs / _help, search_guide, read_guide
      editing.ts        create / connect / disconnect / delete: box specs, refused objects
                        (they run code), auto-layout, fragment answer, port hints
      console.ts        get_console: bridge console log → tool answer
      audio.ts          measure_audio (meter readings → dBFS, findings), set_audio
  bridge/               the script in Max's [v8] (own tsconfig.json: no DOM, no Node)
    bridge.ts           entry: [v8] setup, message handlers (`pin`, `reset`, `console_line`, …)
    max.d.ts            Max's JavaScript API, as far as the bridge uses it
    commands.ts         the command table, typed by the contract; `execute`
    handler.ts          handler and outcome types
    request.ts          HTTP request check, command JSON → type + params
    http.ts             HTTP transport: server, token, .bridge.json
    host.ts             where the [v8] sits: embedded / standalone, the hosting box, the bridge hosts
    entry.ts            a remembered patcher window and whether it is still open
    shared.ts           the Global all bridges share
    target.ts           the patch to edit: focus tracking, pin, the patch the bridge opens
    location.ts         the level inside the target (subpatchers)
    ids.ts              stable `obj-<n>` ids
    box.ts              a box's identity and rectangle
    snapshot.ts         live patch → PatchContext, id → object
    mutations.ts        create / connect / disconnect / delete / fragment
    navigation.ts       get_context, list_patches, select_patch, open / close_subpatcher
    taps.ts             the objects the abstraction wires to the [v8]
    console.ts          Max console: the `console_line` messages, get_console
    console-log.ts      the console log: numbering, errors, cursor
    audio.ts            audio: the `audio_*` messages, measure / get / set_audio
    audio-window.ts     the time window of a measurement
  chat/                 the in-Max chat
    chat.ts             [node.script] entry: chat, spawns claude, pin / reset / target with the bridge
    claude-stream.ts    stream-json parsing + status lines for the chat
    ui-protocol.ts      Max ↔ jweb selectors and JSON text codec
    ui/app.ts           the [jweb] page
scripts/
  ui-server.ts          Bun static server for UI (port 5173)
  link-package.ts       symlink the repo into Max's Packages folder
  build-mcpb.ts         pack the Claude Desktop extension into dist/
code/
  max_assistant.chat.js build artifact — loaded by [node.script]
  mcp-server.js         build artifact — MCP server for any client
javascript/
  max_assistant.bridge.js  build artifact — loaded by [v8] (Max finds it by name on its search path)
patchers/
  max_assistant.bridge.maxpat  the bridge abstraction: [v8 max_assistant.bridge.js #1 #2] + console tap + audio meters
ui/                     index.html, style.css, app.js (build artifact)
extras/                 the two patchers listed in Max's Extras menu
package-info.json       Max Package manifest
manifest.json           MCP Bundle manifest (Claude Desktop extension)
.claude-plugin/         Claude Code plugin + marketplace manifests
skills/max-patching/    the plugin's skill: setup and troubleshooting
reference/              Max 9 PDF reference
.mcp.json               MCP config for the claude CLI spawned by the chat
.bridge.json            runtime: bridge port + token (gitignored)
```

`code/*.js`, `javascript/max_assistant.bridge.js` and `ui/app.js` are build
artifacts tracked in git so Max loads them without a build step. Edit `src/`
and run `bun run build`.

## Request flow (chat inside Max)

1. `[jweb]` → `prompt <text>` → `chat.ts` spawns
   `claude --print --mcp-config .mcp.json --strict-mcp-config --session-id|--resume`.
2. Claude calls MCP tools; each tool POSTs to the bridge
   (`127.0.0.1:<port>/command`, header `x-bridge-token`), which the chat
   patcher's `[max_assistant.bridge http standalone]` serves in `[v8]`.
3. The bridge picks the target patcher, runs the command and answers the
   request (mutations include a fresh snapshot, which the MCP server turns
   into `warnings`).
4. The final answer goes to `[jweb]` as `appendAssistant`.

`new chat` resets the Claude session and the bridge's target, location and id registry.

## MCP server

`src/server/mcp-server.ts`, built to `code/mcp-server.js`. MCP TypeScript SDK **v2**
(`@modelcontextprotocol/server`); `serveStdio` serves both 2025-11-25 clients
(Claude Desktop / Code today) and stateless 2026-07-28 clients. Usage rules are
sent as server `instructions`. Errors are tool results with `isError: true`
and a hint for the model. `MAX_BRIDGE_INFO` names the bridge file to read
(set by the extension and the plugin, and by tests).

### Tools

| Tool | Hints | Purpose |
| ---- | ----- | ------- |
| `get_patch_context` | read-only | live patch: `patch`, `path` (subpatchers entered), objects (id, maxclass, text, rect [x,y,w,h], inlets, outlets, `subpatcher: true` for a `[p name]` box), connections `{from, outlet, to, inlet}` by id, warnings |
| `list_patches` | read-only | open patches `{title, target}`; `target` marks the one being edited |
| `select_patch(title)` | write | lock edits to the patch with this title; `null` follows the focused window again |
| `open_subpatcher(id)` / `close_subpatcher` | write | go into a `[p name]` box / up one level; answers with that level |
| `get_object_connections(id)` | read-only | inputs/outputs of one object |
| `get_console(after?, errors_only?)` | read-only | Max console lines `{seq, kind: error \| message, source, text}` + `next`, the cursor to pass as `after`. Nothing a `[v8]` prints |
| `measure_audio(seconds?)` | read-only | meter channels 1 and 2 of the audio output for `seconds` (0.2–5, default 1): `dsp`, `seconds`, per channel `{channel, peak, rms, peak_dbfs, rms_dbfs}`, `findings` |
| `set_audio(on)` | write | turn Max's audio on or off; answers `dsp`, the state read back. On = sound on the user's speakers |
| `search_objects(query)` | read-only | find objects by function (name, digest, category, tags) |
| `get_object_docs(name, item?)` | read-only | compact reference (inlets, outlets, args, messages, attributes as one-liners, ~10× smaller than the XML); `item` → full text of one message/attribute (e.g. `filtergraph~` `mode` list) |
| `get_object_help(name)` | read-only | help patch as objects + connections |
| `search_guide(query)` / `read_guide(path, focus?)` | read-only | Max User Guide (FTS4) |
| `create_patch_fragment(objects, connections)` | write | many boxes + cords, auto-layout; `box`: object / message / comment. Items that fail don't stop the rest: `failed: { objects: [{name, error}], connections: [{from, outlet, to, inlet, error}] }` |
| `create_object(text, x, y, box?)` | write | one box |
| `connect_objects(from, outlet, to, inlet)` | write | add a patchcord (same shape as `connections`) |
| `disconnect_objects` | destructive | remove a patchcord |
| `delete_object` | destructive | remove a box |

Connections are not checked up front: `[v8]` can't read port counts, and the
reference pages are wrong for objects whose ports depend on their arguments
(`pack`, `route`, `trigger`). Max is asked to connect and the bridge verifies
the cord. When a cord is refused and both objects exist, the error of
`connect_objects` / `create_patch_fragment` carries `ports`: `outlets` of the
source class and `inlets` of the destination class (`id`, `type`, `digest`
from the reference page) and a `note` that these are the documented defaults.

### Console

`get_console` reads the log the bridge keeps of the abstraction's `[console]`
(the last 500 lines; a new `[console]` first gets what the Max console
already holds). A line reaches the script as one message,
`console_line <type> <object name> <text>`.

The tap must not feed on itself: a message the `[v8]` cannot take — the
script does not compile, a handler is missing or throws — makes Max print an
error line, and that line, delivered, would print the next one, without end
(seen: thousands of lines a second). So the abstraction never delivers a line
whose object name is `v8`: `[console]` sends type, then text, then name
(right to left), the `[join]` that holds them sends the line only when a name
arrives, and `[route v8 …]` keeps that name away from it. The script takes no
part in this, so it holds when the script is broken.

What is lost, for good:

- **Everything a `[v8]` object prints** — JavaScript errors and `post()` of
  any `[v8]` in any patch, the bridge's own lines, and a `[print v8]`.
- Lines of an object named `bang`, `set` or `triggers` (a `[print set]`):
  `[join]` would take such a name as a command.
- The text, not the line, when it starts with the word `bang` or `separator`
  (`print: bang` is logged with an empty text): `[tosymbol]`, which makes the
  text one symbol, would take it as a command.
- The text is rebuilt from Max atoms, not copied: commas and quotes are gone,
  numbers are reformatted (`0.5` → `0.5000`), 2048 characters at most.
- Lines printed while the script is broken or reloading.

### Audio

`measure_audio` reads the abstraction's meters; it never turns audio on.
`[peakamp~]` reports, when banged, the largest absolute sample since its last
report; `[average~]` in `rms` mode is set to a window of `seconds × sampling
rate` samples and read through `[snapshot~]`. The bridge cannot answer later,
so the MCP server sends the bridge command twice, `seconds` apart: the first
starts the reading, the second returns it. dBFS values (`20·log10`, `null`
for silence) and the findings are computed in `src/server/tools/audio.ts`. With audio off
the answer comes at once: `dsp: false`, zeros.

`set_audio` sends `; dsp start` / `; dsp stop` — Max's global audio switch —
and then asks the bridge for the state until `[dspstate~]` has reported the
change (about 0.1 s; it gives up after 2 s and answers with the state it
found).

Limits:

- **Channels 1 and 2 of the physical output only** — what `[adoutput~]` gives
  by default, after Max's I/O mapping. Other channels are not measured, and
  neither is anything that does not reach the audio output.
- **Level only.** Peak and RMS say that there is signal and how loud it is,
  nothing about pitch, timbre or whether it is the intended sound.
- It measures everything Max plays, not one patch, and at most 5 s per call.
  Above 96 kHz the RMS window is shorter than 5 s (the meter holds 480000
  samples); the answer's `seconds` says how long it was.
- One measurement at a time: a second client measuring meanwhile restarts
  the meters, and so does switching audio. The measurement that was cut
  short fails and has to be repeated.
- Audio started for one window only (`startwindow`) has not been tried.
- The model is told to announce `set_audio(on: true)`, keep levels low and
  switch audio off again; nothing enforces that.

### Safety

The model acts on text it did not write (a patch, the console, a guide page),
so the MCP server refuses to create object boxes that run arbitrary code
inside Max (`src/server/tools/editing.ts`): `js`, `jsui`, `v8`, `v8ui`, `v8.codebox`,
`jstrigger` (JavaScript), `node.script`, `node.codebox` (a Node.js process),
`mxj`, `mxj~` (Java) and `jit.gl.lua` (Lua). `create_object` fails;
`create_patch_fragment` fails that box only. The error asks the user to add
the object by hand.

This is a check on the class name of a new box, nothing more. Not covered:

- **Messages.** The model can write any text into a message box (also
  `; max …` messages to Max itself). It is sent only when the box is
  triggered — by a click, or by an object connected to it, which the model
  can create too.
- **Abstractions, subpatchers and externals** are not inspected: a patcher
  file or a third-party external (for example a `shell` object, which Max
  does not ship) is created like any other object, whatever it contains.
- **Code objects already in the patch** can be connected to and sent
  messages.
- **`jweb`** (JavaScript in a web page, not in Max) and the expression
  languages (`expr`, `gen`, shaders) are allowed.
- The bridge itself accepts any command from a local process that can read
  `.bridge.json`; the refusal lives in the MCP server.

### Resources and prompts

- `max://patch/current` — live patch snapshot (attach it in Claude Desktop).
- `max://object/{name}` — compact reference page; `name` autocompletes.
- Prompts: `build_patch(description)`, `explain_patch`, `debug_patch`.

## Conventions

- **TypeScript is as strict as it gets** (`tsconfig.json`: `strict`,
  `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`,
  `noPropertyAccessFromIndexSignature`, unused locals/parameters are errors).
- **No optional properties, no `undefined`.** A value that may be absent is
  `T | null`, and every field is always present — in our types, in function
  parameters and on the bridge wire. Foreign input is converted at its
  boundary: `parseEvent` (claude CLI JSON), `convertMaxpat` (.maxpat files),
  tool arguments (zod schema → handler defaults), `window.max` in the UI,
  Max's JavaScript API in the bridge (`src/bridge/max.d.ts` says what Max
  returns — `null`, 0 / 1; the modules that read it convert).
- **Two runtimes, two type-checks.** `src/bridge` runs in Max's `[v8]`: its
  `tsconfig.json` extends the root one (same strictness) with `lib: ESNext`
  and no `types`, so the DOM, Node and Bun do not exist there and Max's
  globals (`File`, `post`, `outlet`…) do. The bridge's tests run under Bun and
  are checked by the root `tsconfig.json`, with the modules they import —
  those that do not touch Max. `bun run typecheck` runs both.
- **The bridge is compiled against the contract**: its command table
  (`src/bridge/commands.ts`) is typed by `BridgeCommands`, so a command, a
  param or a result the contract changes fails `tsc` until the bridge follows.
- **One shape per concept**: a patchcord is `{ from, outlet, to, inlet }`
  everywhere (tools, bridge, snapshots).
- `bun run audit` = typecheck + biome + knip; keep it clean.

## Reference PDFs (`reference/`)

| File | Contents | When to use |
| ---- | -------- | ----------- |
| `Max9-UserGuide-en.pdf` | Full Max 9 guide | UI, patching, objects, **jweb API**, Presentation Mode |
| `Max9-JS-API-en.pdf` | JS API for `[js]` / `[jsui]` / `[v8]` | Code inside Max `js`, `jsui`, `v8`, `v8.codebox` objects |
| `Max9-NodeForMax-API-en.pdf` | Node for Max (`max-api`) | Node.js ↔ Max communication (`Max.outlet`, handlers) |
| `Max9-LOM-en.pdf` | Live Object Model | Working with Ableton Live via Max for Live |

Read PDFs with the `Read` tool and `pages: "1-20"` (20-page maximum per call).

## Bun runtime

For tooling (scripts, tests, builds) use Bun commands instead of Node
equivalents. Code bundled into `code/*.js` must also run under Node: no `bun:`
imports there (`build:mcpb` refuses them).

- `bun <file>` instead of `node` / `ts-node`
- `bun install` / `bun run <script>` / `bunx <pkg>`
- `bun test` instead of jest / vitest
- `.env` is loaded automatically — no dotenv needed

Preferred Bun APIs:

- `Bun.serve()` instead of express
- `node:sqlite` (shipped code) / `bun:sqlite` (tests) instead of better-sqlite3
- `Bun.file` instead of `node:fs` readFile / writeFile
- `WebSocket` built-in — no `ws` package needed
- `` Bun.$`cmd` `` instead of execa

