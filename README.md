# Max Assistant

A Max Package and an MCP server that let any MCP agent — Claude Code, Codex,
Claude Desktop — read and build patches in a running Max.

## Overview

The package adds one patcher to Max's **Extras** menu, **Max Assistant
Bridge**. It holds one object, `[max_assistant.bridge standalone]`, which
serves a local HTTP endpoint (Max 9.2's `require("http")` inside v8) and
executes patch commands against the live patcher.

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
any MCP client. The rules for using the tools are sent as MCP server
`instructions`, so every client gets them.

```
 MCP client (Claude Code, Codex, Claude Desktop…)
        │ stdio (MCP)
        ▼
 code/mcp-server.js
        │ HTTP 127.0.0.1 (.bridge.json: port + version; .bridge-token)
        ▼
 [max_assistant.bridge standalone]   (Extras > Max Assistant Bridge)
        │
        ▼
 live patcher
```

One bridge serves at a time: a bridge that starts closes the server of the one
before it and writes `.bridge.json`; one that stops takes its port out of the
file again. A bridge embedded in another patch therefore takes over when that
patch is opened, and none serves once it is closed. The Extras patcher does not
take back by itself: close and reopen it.

Nothing is saved to disk unless `save_patch` is called, and the bridge never
polls: commands are request/response messages, and the patch is read live
(`Patcher.apply` + `Maxobj.patchcords`). Every command is answered at once: the
HTTP server of `[v8]` drops a request that is not answered in the turn that
read it (Max 9.2), so what takes time — a measurement, audio switching, a patch
opening — is several commands, and the MCP server waits in between.

### Which patch gets edited

- The Extras patcher in its own window (`[max_assistant.bridge standalone]`
  typed straight into a top-level patch): the most recently focused **other**
  patcher window. Click your patch, then ask the agent. When no patch was
  chosen or focused yet, the first edit opens a new "assistant work"
  patcher; its window is shown without bringing Max to the front. A patch
  that hosts a bridge — the Extras patcher, or a patch with an embedded
  bridge — is never a target: every bridge registers its host with the others.
  The agent chooses a patch with `list_patches` and `select_patch`: a title
  locks the target, so focusing other windows doesn't change it; `null`
  follows focus again. `open_patch` opens a file and locks the target to it;
  it is also the way to choose between two patches of the same title.
  **The target never moves to another patch by itself.** When it is closed,
  every command that needs it is refused and names it; when its file is open
  again, work goes on. A file Max was asked to open is not asked for a second
  time until its window was seen, or the user was back at Max: Max would open
  a second copy. Only the user, by going to another window while nothing
  is locked, or the agent, with `select_patch` or `open_patch`, changes it.
  With Max in front the bridge sees all windows. In the background
  `max.frontpatcher` is null, and Max's window list can only be walked from a
  window to the back, so the bridge starts from its own and from every patch it
  knew before that is still open. A patch opened in the background is missing,
  until the user clicks Max, only when its window is in front of all of these.
  After Max starts or the script reloads the bridge follows no patch until a
  patcher window of Max has been in front once or a patch was chosen.
- Bridge embedded in your patch — `[max_assistant.bridge]` typed into it, or
  the Extras patcher loaded in a `bpatcher`: that patch. The box hosting the
  bridge is hidden from the agent and can't be deleted or connected by it.
  `select_patch` is an error here. (A bare `[v8 max_assistant.bridge.js]` is no
  substitute: in the patch itself it does not serve — nor does the
  abstraction's own file, opened as a patch — and inside a subpatcher it can't
  read the console, measure audio or switch it.)

Inside the target the agent works on one level at a time: the patch itself,
or a subpatcher it entered with `open_subpatcher` (left with
`close_subpatcher`). Every snapshot, and the answer to every edit, says where
that is: `patch`, `{title, path}` with its file on disk (`null`: never saved),
and `level`, the subpatcher names from the top. Only
`[p name]` boxes can be entered (`subpatcher: true`): an abstraction or a
bpatcher loads a file, and editing one instance would silently differ from the
file. The location starts at the
top level again when the target becomes another patch; when the subpatcher is
deleted, or is not in the file Max read again, or the target changes while the
agent is inside, the next command that reads or edits the level fails once
instead of landing on the wrong one.
An `obj-<n>` id is never given twice, nor when a box of the level is named so,
so an old one finds nothing instead of another object.

## Features

- **Live patch context** — objects, stable ids (`varname` or `obj-<n>`),
  connections; no auto-save.
- **Choosing the patch** — `list_patches`, `select_patch`.
- **Project files** — `get_project_files` says where the patch, its
  abstractions and its scripts are on disk, so the agent edits them with its
  own file tools; `open_patch`, `save_patch`, `reload_patch` and
  `restart_script` do the part only the running Max can do. See
  [Files](#files).
- **Subpatchers** — `open_subpatcher` / `close_subpatcher`; all tools then
  read and edit that level. A subpatcher is created like any object
  (`p name`); `inlet` / `outlet` objects inside become its ports.
- **Object search** — `search_objects` finds objects by what they do
  (index over the `*.maxref.xml` of Max and of the installed packages).
- **Reference + help lookup** — `get_object_docs`, `get_object_help`, by any
  name Max knows an object by. See [Object names](#object-names).
- **User Guide search** — `search_guide` / `read_guide` over the guide that
  ships with Max (concepts and idioms, not just single objects).
- **Boxes as typed** — Max itself reads the text of an object, so `scale 0 127
  0. 1.`, quotes and attributes mean what they mean when a user types them.
  The content of a message or a comment stays as it was written, commas, `;` and
  `$1` included. Only one that starts with `@` goes in as atoms, where `1.`
  becomes `1`. `boxtext` is empty for message boxes, so the bridge remembers
  the text it wrote (until Max reads the patch from its file again: it may say
  something else); hand-typed message boxes show an empty `text`.
- **Patch editing** — `create_objects` (boxes + cords in one call,
  auto-layout), `connect_objects`, `disconnect_objects`, `delete_object`.
- **Port hints** — when Max refuses a patchcord, the error carries the
  documented outlets and inlets of the two objects.
- **No code objects** — the assistant refuses to create objects that run
  code (`js`, `v8`, `node.script`, `mxj`…). The user can allow `node.script`
  and `v8` with scripts of the project; see [Script boxes](#script-boxes) and
  [Safety](#safety).
- **Self-checks** — every result carries `warnings`: signal feedback loops
  without a delay ("infinite recursion") and invalid (`jbogus`) objects.
- **Max console** — `get_console` returns what Max printed (errors flagged),
  so the agent sees a bad attribute or a DSP error. Not what `[v8]` objects
  print: see [Console](#console).
- **Audio check** — `measure_audio` meters what Max sends to channels 1 and 2
  of the audio output (peak, RMS, dBFS, findings: audio off / silent /
  clipping / one channel silent); `set_audio` turns Max's audio on or off.
  Level only, see [Audio](#audio) for the limits.

## Installation

Requires Max 9.2+ on macOS; for Windows see [Windows](#windows).

**From the archive.** Take `max_assistant-<version>.zip` from the repository's
[Releases](https://github.com/dimadem/max_assistant/releases) and unpack it into
Max's Packages folder, so that `~/Documents/Max 9/Packages/max_assistant` holds
`package-info.json`:

```bash
unzip max_assistant-<version>.zip -d ~/"Documents/Max 9/Packages"
```

Restart Max: packages are loaded at launch. Nothing else has to be installed:
the MCP server runs under the Node that is inside Max (22.18 in Max 9.2.2), or
any other from 22.13 on. To update, put the new folder in place of the old one,
then restart Max and the MCP client.

**From source.** Needs [Bun](https://bun.sh):

```bash
bun install
bun run build                 # build:bridge + build:mcp
bun run link:max              # symlink this repo into ~/Documents/Max 9/Packages
```

Restart Max. The repository *is* the package — Max uses `extras/`, `patchers/`,
`javascript/` and `package-info.json`; the rest is not for Max.

## Usage

In Max, open **Extras > Max Assistant Bridge** and keep it open. Click the
patch you want edited, then ask your agent.

The bridge writes its port and version to `.bridge.json` in the package folder
(`null` when it stops); the server reads the file named by `MAX_BRIDGE_INFO`, or
`../.bridge.json` next to `code/` when the variable is not set. The Claude
Desktop extension and the Claude Code plugin both set it to
`~/Documents/Max 9/Packages/max_assistant/.bridge.json`, so they need the
package installed there.

The commands below start the server with the Node inside Max. They hold for both
ways of installing; with a Node 22.13+ of your own, `node` will do in its place.

The token every command carries is in `.bridge-token` in the same folder. The
server makes it at the first command (Max's `[v8]` has no secure random
numbers); the bridge only reads it.

The server sends commands only to a bridge of its own version; otherwise the
error says which of the two is older. Older bridge: update the package, then
close and open **Extras > Max Assistant Bridge**. Older server: update it and
restart the session of the MCP client.

### Claude Code

**As a plugin.** The repository is a plugin
(`.claude-plugin/plugin.json`: the MCP server, started with `node`, and two
skills: `max-patching`, which covers setup and "bridge is not running", and
`max-project`, rules for developing the files of a Max project) and its
own marketplace (`.claude-plugin/marketplace.json`):

```bash
claude plugin marketplace add ./max_assistant          # a local clone (start a relative path with ./)
claude plugin marketplace add dimadem/max_assistant    # or the GitHub repository
claude plugin install max-assistant@max-assistant
```

Inside a session the same commands are `/plugin marketplace add …` and
`/plugin install …` (see
[Install and manage plugins](https://code.claude.com/docs/en/discover-plugins)).
Not verified yet in a live Claude Code session. The plugin needs a Node 22.13+
of your own on `PATH`; without one, add the server by hand.

**By hand:**

```bash
claude mcp add --scope user max-msp -- \
  "/Applications/Max.app/Contents/Resources/C74/packages/Node for Max/source/bin/osx/node/node" \
  "$HOME/Documents/Max 9/Packages/max_assistant/code/mcp-server.js"
```

### Codex

`~/.codex/config.toml` (checked with Codex 0.179; write your home folder out):

```toml
[mcp_servers.max-msp]
command = "/Applications/Max.app/Contents/Resources/C74/packages/Node for Max/source/bin/osx/node/node"
args = ["/Users/you/Documents/Max 9/Packages/max_assistant/code/mcp-server.js"]
default_tools_approval_mode = "approve"
```

Without the last line Codex cancels the deletion of objects; with it Codex runs
every tool of this server without asking.

### Claude Desktop

**As an extension.** Take `max_assistant-<version>.mcpb` from
[Releases](https://github.com/dimadem/max_assistant/releases), or build it with
`bun run build:mcpb` (an MCP Bundle: `manifest.json` + the built server, run by
Claude Desktop with Node). Install it in Claude Desktop: Settings > Extensions >
Advanced settings > Install Extension… Its setting **Allow project scripts** is
the server's `MAX_ALLOW_SCRIPTS`, off by default. The extension is the server
only: the package has to be in Max as well.

**By hand** —
`~/Library/Application Support/Claude/claude_desktop_config.json` (absolute
paths: Desktop doesn't inherit your shell PATH):

```json
{
  "mcpServers": {
    "max-msp": {
      "command": "/Applications/Max.app/Contents/Resources/C74/packages/Node for Max/source/bin/osx/node/node",
      "args": ["/Users/you/Documents/Max 9/Packages/max_assistant/code/mcp-server.js"]
    }
  }
}
```

Not verified yet: installing the `.mcpb` in Claude Desktop. The bundle is built
and validated by `mcpb pack` only.

### Script boxes

By default the agent cannot create a box that runs code. To let it create
`node.script` and `v8` boxes that run a script of the patch's project, set
`MAX_ALLOW_SCRIPTS` to `1` (or `true`) in the environment of the MCP server and
restart the server. Read [Safety](#safety) first: this lets the agent run code
it wrote itself.

- Claude Code: `claude mcp add max-msp -e MAX_ALLOW_SCRIPTS=1 -- node /path/to/max_assistant/code/mcp-server.js`
- Codex: `env = { MAX_ALLOW_SCRIPTS = "1" }` under `[mcp_servers.max-msp]`
- Claude Desktop, by hand: `"env": { "MAX_ALLOW_SCRIPTS": "1" }` next to `"args"`
- Claude Desktop, as an extension: the switch **Allow project scripts** in its settings

### Windows

**Not tested on Windows**: neither the bridge nor the server was ever run there.
The server looks where Max's User Guide says things are:

- the `Max 9` folder of the user, `%HOMEDRIVE%%HOMEPATH%\Documents\Max 9` (the
  package goes into its `Packages`), and that of all users,
  `%HOMEDRIVE%\ProgramData\Max 9`;
- Max's own files in the `resources` folder next to `Max.exe`, in
  `\Program Files\Cycling '74\Max 9`. The guide does not say on which drive —
  taken to be the one of the home folder — nor what is inside `resources`: taken
  to be what is there on macOS. If that is wrong, or Max is installed elsewhere,
  the documentation tools find nothing.

The guide does not say where the Node inside Max is: use a Node 22.13+ of your
own. The Claude Code plugin finds the bridge through `HOME`, which Windows
itself does not set: add the server by hand, with the path of
`code\mcp-server.js` in the package folder.

## Scripts

| Command                 | Purpose                                                     |
| ----------------------- | ----------------------------------------------------------- |
| `bun run build`         | `build:bridge && build:mcp`                                 |
| `bun run build:bridge`  | `src/bridge/bridge.ts` → `javascript/max_assistant.bridge.js` (IIFE for `[v8]`) |
| `bun run build:mcp`     | `src/server/mcp-server.ts` → `code/mcp-server.js` (node)    |
| `bun run build:mcpb`    | `build:mcp`, then `dist/max_assistant-<version>.mcpb`       |
| `bun run build:package` | `build`, then `dist/max_assistant-<version>.zip`: the Max package without the sources (needs `zip`) |
| `bun run link:max`      | symlink the repo into `~/Documents/Max 9/Packages` (Windows: a junction) |
| `bun run mcp`           | start the MCP server (normally spawned by the MCP client)   |
| `bun run audit`         | typecheck (both configurations) + biome check + knip + `bun outdated` |

Both archives carry `LICENSE` and `THIRD_PARTY_LICENSES.txt`, the license texts
of the libraries inlined in the server, collected from `node_modules`. The MCP
SDK has libraries inlined itself (ajv and others) without their texts: that is
why `ajv`, `ajv-formats` and `content-type` are devDependencies. The build stops
when a text is missing, or when the versions in `package-info.json`,
`manifest.json` and `.claude-plugin/plugin.json` differ. The version the server
tells its clients is that of `package-info.json` at the time of `build:mcp`.

### CI and releases

`.github/workflows/ci.yml` runs on every push and pull request: typecheck, biome,
tests, knip, then a build that must give the committed `code/` and `javascript/`,
and both archives. It runs without Max: tests that read its reference pages are
skipped. The Bun version is `packageManager` in `package.json`; build with the
same one, another may write other files.

`.github/workflows/release.yml` runs on a tag `v<version>`: the same checks, then
a GitHub Release with the `.zip` and the `.mcpb`. A tag that does not name the
version of `package-info.json` is refused.

## Tech Stack

- **Tooling**: Bun (build, tests, scripts)
- **Runtime**: the MCP server is plain Node code (`node:sqlite`, Node 22.13+)
  and runs under `node` or `bun`; the bridge is a script for Max's `[v8]`
- **Packaging**: Max package as a zip, MCP Bundle for Claude Desktop
  (`manifest.json`, `@anthropic-ai/mcpb`), Claude Code plugin
  (`.claude-plugin/`, `skills/`)
- **MCP**: `@modelcontextprotocol/server` v2 + `zod` v4

## Hot-reload

- `javascript/max_assistant.bridge.js` — reloaded by `[v8]` (`autowatch: 1`)
  when `bun run build:bridge` rewrites it. The reloaded script has forgotten
  the target, the location and the ids, and follows no patch until a patcher
  window of Max has been in front or a patch was chosen. It starts a new HTTP
  server and writes `.bridge.json` again; the token stays the same. After a
  change of `BRIDGE_VERSION` (`src/shared/bridge-contract.ts`; raise it when the
  contract changes) the running MCP servers refuse to talk to it until they are
  restarted.
- `patchers/max_assistant.bridge.maxpat` — Max reloads the open instances
  when the file is saved. Do not save it while Max has a window the bridge
  made itself (the "assistant work" patcher) open: Max 9.2.1 crashed once
  right after such a save, in its own toolbar code, on a freed patcher. The
  cause is not proven; close that window and turn audio off first.

## Project layout

```
src/                    by where the code runs
  shared/               what the bridge and the server have in common
    bridge-contract.ts  MCP ↔ [v8 max_assistant.bridge.js] command contract (params + results)
    patch.ts            the shape of a patch: boxes, connections by id, which patch and level
  server/               the MCP server (Node/Bun, stdio)
    mcp-server.ts       entry: finds the bridge file, serves over stdio
    create-server.ts    the server: registers the groups below, over one bridge
    instructions.ts     the server `instructions`: rules for using the tools
    resources.ts        max://patch/current, max://object/{name}
    prompts.ts          build_patch, explain_patch, debug_patch
    bridge-client.ts    `Bridge`: calls it (.bridge.json), if it is of the same version; time limit, errors
    bridge-token.ts     the token: makes .bridge-token, or reads it
    fake-bridge.ts      test-only: a bridge without Max, its answers typed by the contract
    test-client.ts      test-only: a client of either protocol revision, of a server in the test or in a process
    package-root.ts     the package folder: nearest ancestor with package-info.json
    patch-view.ts       the patch as the model sees it; warnings: feedback loops, jbogus objects
    max-paths.ts        where Max is on macOS and Windows, Max paths ↔ system paths
    project-files.ts    the .maxproj around a patch, the file a script box runs
    code-objects.ts     objects that run code: refused, or by MAX_ALLOW_SCRIPTS those with a project's script
    port-hints.ts       the documented ports of two objects whose cord Max refused
    max-docs.ts         Max's documentation on disk; name of an object → its page, its help patch
    object-index.ts     reads *.maxref.xml: search index, compact page
    maxpat.ts           the .maxpat format → boxes and connections
    help-patch.ts       the tabs of a *.maxhelp
    guide.ts            User Guide search/read (node:sqlite, FTS4)
    tools/              the tools, one module per group
      tool.ts           annotation hints (`READ`, `WRITE`…), results (`json`, `fail`)
      reading.ts        get_patch_context, get_object_connections
      navigation.ts     list_patches, select_patch, open / close_subpatcher
      files.ts          get_project_files, open / save / reload_patch, restart_script
      docs.ts           search_objects, get_object_docs / _help, search_guide, read_guide
      editing.ts        create / connect / disconnect / delete: box specs, answers
      console.ts        get_console: bridge console log → tool answer
      audio.ts          measure_audio (meter readings → dBFS, findings), set_audio
  bridge/               the script in Max's [v8] (own tsconfig.json: no DOM, no Node)
    bridge.ts           entry: [v8] setup, message handlers (`console_line`, `audio_*`, …)
    max.d.ts            Max's JavaScript API, as far as the bridge uses it
    commands.ts         the command table, typed by the contract; `execute`
    handler.ts          handler and outcome types
    request.ts          HTTP request check, command JSON → type + params
    http.ts             HTTP transport: server, .bridge.json, reading .bridge-token
    host.ts             where the [v8] sits: embedded / standalone, the hosting box, the bridge hosts
    open-patch.ts       reading a patch, when two are the same (===), whether one is still open
    shared.ts           the Global all bridges share: data, no patcher and no box
    target.ts           the patch to edit: focus tracking, lock, the patch the bridge opens, closing
    location.ts         the level inside the target (subpatchers)
    ids.ts              stable `obj-<n>` ids
    box.ts              what a box looked like, to find it in a file read again; its rectangle
    snapshot.ts         live patch → PatchContext, id → object
    editing.ts          create / connect / disconnect / delete
    layout.ts           where new boxes go
    navigation.ts       get_context, list_patches, select_patch, open / close_subpatcher
    contents.ts         the patcher files and script boxes of a patch, what is unsaved
    files.ts            get_files, open / save / close_patch
    scripts.ts          get_script_state, control_script, compile_script
    taps.ts             the objects the abstraction wires to the [v8]
    console.ts          Max console: the `console_line` messages, get_console
    console-log.ts      the console log: numbering, errors, cursor
    audio.ts            audio: the `audio_*` messages, measure / get / set_audio
    audio-window.ts     the time window of a measurement
    fake-max.ts         test-only: a Max that runs the built script, for the tests
scripts/
  link-package.ts       symlink the repo into Max's Packages folder
  build-package.ts      pack the Max package into dist/
  build-mcpb.ts         pack the Claude Desktop extension into dist/
  release.ts            shared by the two: one version, license texts, the Node check
.github/workflows/      CI, release on a tag
code/
  mcp-server.js         build artifact — MCP server for any client
javascript/
  max_assistant.bridge.js  build artifact — loaded by [v8] (Max finds it by name on its search path)
patchers/
  max_assistant.bridge.maxpat  the bridge abstraction: [v8 max_assistant.bridge.js #1] + console tap + audio meters
extras/                 the patcher listed in Max's Extras menu
package-info.json       Max Package manifest
manifest.json           MCP Bundle manifest (Claude Desktop extension)
.claude-plugin/         Claude Code plugin + marketplace manifests
skills/max-patching/    plugin skill: setup and troubleshooting
skills/max-project/     plugin skill: rules for developing the files of a Max project
reference/              local copies of the Max PDFs (gitignored)
.mcp.json               project MCP config for Claude Code
.bridge.json            runtime: bridge port + version (gitignored)
.bridge-token           runtime: the token, made by the MCP server (gitignored)
```

`code/mcp-server.js` and `javascript/max_assistant.bridge.js` are build
artifacts tracked in git, so they run without a build step. Edit `src/` and run
`bun run build`.

## MCP server

`src/server/mcp-server.ts`, built to `code/mcp-server.js`. MCP TypeScript SDK **v2**
(`@modelcontextprotocol/server`); `serveStdio` serves both 2025-11-25 clients
(Claude Desktop / Code today) and stateless 2026-07-28 clients. Usage rules are
sent as server `instructions`. Errors are tool results with `isError: true`
and a hint for the model; a search that finds nothing is not one. An argument a
tool does not have is refused. `MAX_BRIDGE_INFO` names the bridge file to read
(set by the extension and the plugin, and by tests).

A command to the bridge fails in one of three ways, and the error says which:
nobody listens at the port (the bridge is not running, nothing happened); no
answer within 10 s; the connection broke before the answer. After the last two
the command may have run, so the agent is told to read the patch before it
repeats it.

### Tools

| Tool | Hints | Purpose |
| ---- | ----- | ------- |
| `get_patch_context` | read-only | live patch: `patch {title, path}`, `level` (subpatchers entered), objects (id, maxclass, text, rect [x,y,w,h], inlets, outlets, `subpatcher: true` for a `[p name]` box), connections `{from, outlet, to, inlet}` by id, warnings |
| `list_patches` | read-only | open patches `{title, path, target}`; `path` is the file (`null`: never saved), `target` marks the one being edited |
| `select_patch(title)` | write | lock edits to the patch with this title; `null` follows the focused window again. The level becomes the top one |
| `open_subpatcher(id)` / `close_subpatcher` | write | go into a `[p name]` box / up one level; answers with that level |
| `get_project_files` | read-only | `patch {title, path, unsaved}`, `project` (the `.maxproj` or `null`), `abstractions [{path, unsaved}]`, `scripts [{object, file, path, patcher, running}]`: files on disk, see [Files](#files) |
| `open_patch(path)` | write | open a `.maxpat` in Max and lock edits to it. Answers `{patch, already_open}`, `true` when it was only chosen. Starts the patch |
| `save_patch` | destructive | overwrite the patch's file with what Max has. Answers `{patch, saved}`: `true` once the file has changed, `false` when Max had no unsaved edits and the file was left alone |
| `reload_patch` | destructive, not idempotent | close the patch and open it from its file, to start all of it anew; refused while anything in it is `unsaved`. Answers `{patch}` |
| `restart_script(path)` | destructive, not idempotent | node.script: stop and start its process; js, v8, jsui, v8ui: read the file and compile. Answers `{path, boxes, running}` |
| `get_object_connections(id)` | read-only | inputs/outputs of one object |
| `get_console(after?, errors_only?, limit?)` | read-only | the last `limit` (50) Max console lines `{seq, kind: error \| message, source, text}`, `skipped` (how many older ones were left out) and `next`, the cursor to pass as `after`. Nothing a `[v8]` prints |
| `measure_audio(seconds?)` | read-only | meter channels 1 and 2 of the audio output for `seconds` (0.2–5, default 1): `dsp`, `seconds`, per channel `{channel, peak, rms, peak_dbfs, rms_dbfs}`, `findings` |
| `set_audio(on)` | write | turn Max's audio on or off; answers `dsp`, the state read back. On = sound on the user's speakers |
| `search_objects(query, limit?)` | read-only | find objects by function: `{results: [{name, category, digest, tags, seealso}]}`; without a match `results` is empty and a `hint` says what to try |
| `get_object_docs(name, item?)` | read-only | compact reference (inlets, outlets, args, messages, attributes as one-liners, ~10× smaller than the XML); `item` → full text of one message/attribute (e.g. `filtergraph~` `mode` list) |
| `get_object_help(name, tab?)` | read-only | one tab of the help patch as objects + connections, its name in `tab`, all of them in `tabs`; without `tab` the first one with patchcords |
| `search_guide(query, limit?)` / `read_guide(path, focus?)` | read-only | Max User Guide (FTS4); the search answers `{results: [{path, title, description, snippet}]}`, like `search_objects` |
| `create_objects(objects?, connections?)` | write | boxes `{text, box?, name?, x?, y?}` + cords; `box`: object / message / comment; without `x`/`y` auto-layout. Answers `objects [{name, id}]`, `connected` and, as every edit does, the `patch` and `level` it went to. Items that fail don't stop the rest: `failed: { objects: [{name, error}], connections: [{from, outlet, to, inlet, error}] }` |
| `connect_objects(from, outlet, to, inlet)` | write | add a patchcord (same shape as `connections`) |
| `disconnect_objects` | destructive | remove a patchcord |
| `delete_object` | destructive | remove a box |

Connections are not checked up front: `[v8]` can't read port counts, and the
reference pages are wrong for objects whose ports depend on their arguments
(`pack`, `route`, `trigger`). Max is asked to connect and the bridge verifies
the cord. When a cord is refused and both objects exist, the error of
`connect_objects` / `create_objects` carries `ports`: `outlets` of the
source class and `inlets` of the destination class (`id`, `type`, `digest`
from the reference page) and a `note` that these are the documented defaults.

### Object names

The reference pages and help patches are files, and many are not called what the
object is: `*~` is in `times~`. So the server looks a name up in the pages
themselves, then as a file name, then in the mappings Max reads at launch
(`max objectfile t trigger;` in the `init` folders of Max and its packages):
`t` gives the page of `trigger`, `list.len` that of `zl.len`. The answer has the
name of the page. What these files do not say, the server does not know.

- Pages are read from `docs`, help patches from `help`, mappings from `init`: of
  Max, of the packages inside Max, and of those in the user's and the shared
  `Max 9` folder. All of it is read once, at the first use (0.1 s): restart the
  server after installing a package.
- The operators of gen and RNBO patchers are left out: they are no objects of a
  Max patch, and many are named like one.
- The examples of a help patch are in its tabs; its top level has little more
  than a header. A help patch without tabs is shown as it is, `tab: null`.

### Files

The agent edits the code of a project — `.js`, `.mjs`, and `.maxpat` files too
— with its own file tools. The server adds what those cannot do: say which
files the open patch consists of, and make the running Max take a change.

`get_project_files` goes through the whole patch from its top level. A patcher
with a file of its own (abstraction, bpatcher, poly~) is listed once however
often it is loaded; a `[p name]` belongs to the file around it. `scripts` are
the boxes that run a file: js, v8 and node.script (first argument), jsui and
v8ui (attribute `filename`); the codebox objects and `jstrigger` have none.
Max does not say which file a box has loaded, so the server looks where Max
documents that it looks: the folder of the patch, the folder of the patcher
file the box is in, the project (the nearest `.maxproj` up the folders and the
files it lists), and last where the bridge itself finds the name on the search
path. `path` is `null` when that gives no file. Files inside Max.app are left
out.

- **Max takes a changed `.maxpat` by itself**, about 1.3 s after it was
  written: the open patch, and an abstraction loaded in one. All its boxes are
  new then — ids and the text of message boxes the bridge remembered are gone —
  and its node.script processes start again. It stays the target. `loadbang`
  did not fire (tried once).
- **The file wins over unsaved edits.** Max replaces them with what is on disk
  without asking and prints "unsaved changes can be restored by using Undo
  Revert". So the agent is told to check `unsaved` *before* it writes a
  `.maxpat`. What the agent itself builds counts: the bridge marks the patch as
  modified when an edit changed something, so Max also asks before the user
  closes the window.
- **`unsaved` is also true without an edit.** When the script of a node.script
  box changes on disk, Max marks the patcher that holds the box as modified; so
  it does for a v8 with `autowatch = 1`, not for js and jsui. `@watch 0` does
  not prevent it; `"textfile": {"autowatch": 0}` in the box of a node.script, in
  the `.maxpat`, does.
- **`open_patch` waits 5 s for the window**, and so does `reload_patch`. With
  the screen locked Max shows a new window only when the next one opens, and in
  the background the bridge does not see one in front of all it knows. The error
  then says that the patch is most likely open and shows up when the user is
  back at Max, and that `open_patch` is not to be repeated. If it is, the bridge
  does not ask Max again: it would open a second copy.
- **`save_patch` overwrites**, but only when `unsaved` is true for the patch
  itself: otherwise the file is not touched. It saves the patch, not the
  abstractions inside it, and not a patch that never had a file: Max would open
  a dialog. After a save it answers 1.5 s late, because Max misses a change made
  to the file right after its own save (at 0 s; at 1 s it takes it), and its next
  save would overwrite that change.
- **`reload_patch` restarts the whole patch**, `loadbang` included, and leaves
  the target locked to it, at the top level, with new ids. It is refused while
  the patch, or a patcher file inside it, is unsaved — the bridge looks in the
  same turn in which it closes the patch — and when the bridge lives in that
  patch. When the patch closed and was not seen open again, the error names the
  file.
- **`restart_script`** compiles js, v8, jsui and v8ui with the full path of the
  file, which makes them read it. A node.script is stopped, whatever `running`
  says, and started with the arguments in the box's `args` attribute; those a
  patch sends itself (`script start …`) are unknown to the bridge. It succeeds
  when the process still runs 0.7 s after it came up. Why a script failed node
  says at the right outlet of the box only, not in the console. Every box that
  runs the file is restarted, in every instance of an abstraction, except that
  only one instance of a poly~ is seen. A module that a script imports is not a
  script box: restart the script that imports it.
- **`running` is what Max reports.** A box saved with its autostart twice —
  `@autostart 1` in its text and as an attribute — starts two processes; one
  fails, and `running` can be false while the other one runs. Restarting the
  script puts that right.
- With a bridge embedded in the patch only `get_project_files`, `save_patch` and
  `restart_script` work.

All of this was seen in Max 9.2.2 (macOS), with bridge v40 on draft patches.
Not tried: whether every edit the user makes by hand marks the patch as
modified, scripts inside a poly~, and Windows.

### Console

`get_console` reads the log the bridge keeps of the abstraction's `[console]`
(the last 500 lines, of which it shows the newest 50 unless told otherwise; a new `[console]` first gets what the Max console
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
inside Max (`src/server/code-objects.ts`): `js`, `jsui`, `v8`, `v8ui`, `v8.codebox`,
`jstrigger` (JavaScript), `node.script`, `node.codebox` (a Node.js process),
`mxj`, `mxj~` (Java), `jit.gl.lua` (Lua), and `newobj`, whose `@text` can name
any of these. `create_objects` fails that box only. The error asks the user to
add the object by hand.

**With `MAX_ALLOW_SCRIPTS`** ([Script boxes](#script-boxes)) `node.script` and
`v8` are created too, the others are not, when

- the patch is saved, and the first argument is the plain name of a script:
  `.js`, `.mjs` or `.cjs` for node.script; `.js`, which may be left out, for v8;
- the file is beside the patch or listed in its `.maxproj`, and is, links
  resolved, in the project folder: that of the nearest `.maxproj` up the
  folders, without one that of the patch;
- the attributes are among `args`, `autostart`, `defer`, `restart`, `watch`
  (node.script), `parameter_enable`, `parameter_mappable` (v8). Others could
  start another program or file (`node_bin_path`, `options`);
- there are no quotes, backslashes, commas or semicolons in the box, hence no
  file name with spaces.

This keeps the code in files of the project, where the user can read it. It
does not judge the code: the agent writes such a file with its own tools,
creates the box, and `@autostart 1` runs it at once — node.script with all the
rights of the user. Not closed either:

- **Messages to the box**: `script npm install …`, `read` or `compile` with
  another file, an attribute (`node_bin_path …`).
- **A file of the same name on Max's search path.** Max decides which file a
  name means and does not say which one it took. The check looks where Max
  documents that it looks first: beside the patch and in the project.
- **Changes after the check**: of the file, and of the `.maxproj`, which draws
  the bounds and which the agent can write too.
- **The patch.** When the user goes to another patch between the check and the
  creation, the box lands there. A locked target (`select_patch`) prevents it.

Without the switch it is a check on the class name of a new box, nothing more.
Not covered in either case:

- **Messages.** The model can write any text into a message box (also
  `; max …` messages to Max itself). It is sent only when the box is
  triggered — by a click, or by an object connected to it, which the model
  can create too.
- **Abstractions, subpatchers and externals** are not inspected: a patcher
  file or a third-party external (for example a `shell` object, which Max
  does not ship) is created like any other object, whatever it contains.
- **Code objects already in the patch** can be connected to and sent
  messages.
- **Files.** `open_patch` opens any `.maxpat` on the disk, and with it runs
  whatever it contains; `reload_patch` and `restart_script` run what is in the
  files now. What may be written into them is up to the agent's own file tools
  and their permissions. The tools' descriptions ask the agent to tell the user
  before it interrupts a running patch; nothing enforces that.
- **Writing a `.maxpat` acts on the running patch**: Max reads it within
  seconds, starts its node.script processes again, and drops its own unsaved
  changes for it. This happens with any tool that writes the file; the server
  can only say so.
- **`save_patch` keeps no copy** of the file it overwrites.
- **`jweb`** (JavaScript in a web page, not in Max) and the expression
  languages (`expr`, `gen`, shaders) are allowed.
- **The bridge itself** accepts any command that comes with the token; the
  refusal lives in the MCP server. The token is in `.bridge-token`, which only
  its owner can read (mode 600): it keeps out other users of the computer and
  web pages, but not the programs you run — whatever can read your files can
  control the bridge. On Windows mode 600 has no effect: there the access rights
  of the folder decide who can read the file.

### Resources and prompts

- `max://patch/current` — live patch snapshot (attach it in Claude Desktop); an
  error when the bridge does not answer.
- `max://object/{name}` — compact reference page; `name` autocompletes, and is
  percent-encoded like any part of a URI (`%~` is `%25~`). An unknown object is
  the protocol's "resource not found" error.
- Prompts: `build_patch(description)`, `explain_patch`, `debug_patch`.

## Conventions

- **TypeScript is as strict as it gets** (`tsconfig.json`: `strict`,
  `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`,
  `noPropertyAccessFromIndexSignature`, unused locals/parameters are errors).
- **No optional properties, no `undefined`.** A value that may be absent is
  `T | null`, and every field is always present — in our types, in function
  parameters and on the bridge wire. Foreign input is converted at its
  boundary: `convertMaxpat` (.maxpat files), tool arguments (zod schema →
  handler defaults), Max's JavaScript API in the bridge
  (`src/bridge/max.d.ts` says what Max returns — `null`, 0 / 1; the modules
  that read it convert).
- **Two runtimes, two type-checks.** `src/bridge` runs in Max's `[v8]`: its
  `tsconfig.json` extends the root one (same strictness) with `lib: ESNext`
  and no `types`, so the DOM, Node and Bun do not exist there and Max's
  globals (`File`, `post`, `max`…) do. The bridge's tests run under Bun and
  are checked by the root `tsconfig.json`, with the modules they import —
  those that do not touch Max. The others are tested as the built script, in a
  fake Max (`fake-max.ts`). `bun run typecheck` runs both.
- **The bridge is compiled against the contract**: its command table
  (`src/bridge/commands.ts`) is typed by `BridgeCommands`, so a command, a
  param or a result the contract changes fails `tsc` until the bridge follows.
- **One shape per concept**: a patchcord is `{ from, outlet, to, inlet }`
  everywhere (tools, bridge, snapshots).
- `bun run audit` = typecheck + biome + knip; keep it clean.

## Max documentation

Cycling '74's PDFs (User Guide, JS API, Node for Max, Live Object Model) are not
distributed here: Cycling '74 does not allow reproducing them. Keep local copies
in `reference/` if you need them (gitignored). The documentation is in Max
itself and at <https://docs.cycling74.com>.

## Bun runtime

For tooling (scripts, tests, builds) use Bun commands instead of Node
equivalents. Code bundled into `code/*.js` must also run under Node: no `bun:`
imports there (`build:mcpb` and `build:package` refuse them).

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

## License

Copyright (C) 2026 Dima Dem. [GPL-3.0-only](LICENSE): use, change and share it;
who distributes a changed version has to offer its source under the same
license. `code/mcp-server.js` contains the MCP TypeScript SDK (Apache-2.0, in
part MIT) with the libraries inlined in it (ajv and others: MIT, fast-uri:
BSD-3-Clause), and zod (MIT); their texts are in `THIRD_PARTY_LICENSES.txt` of
the release archives.
