# Contributing

How Max Assistant works and how to change it. Installing and using it is in the
[README](README.md).

- [How it works](#how-it-works)
- [Project layout](#project-layout)
- [Building and checking](#building-and-checking)
- [Working with a live Max](#working-with-a-live-max)
- [Conventions](#conventions)
- [The tools](#the-tools)
- [The patch that is edited](#the-patch-that-is-edited)
- [What Max does](#what-max-does)
- [Safety](#safety)
- [Not verified](#not-verified)

## How it works

```
 MCP client (Claude Code, Codex, Claude Desktop…)
        │ stdio (MCP)
        ▼
 code/mcp-server.js                  the server, under Node
        │ HTTP 127.0.0.1             (.bridge.json: port + version; .bridge-token)
        ▼
 [max_assistant.bridge standalone]   the bridge, in Max (Extras > Max Assistant Bridge)
        │
        ▼
 live patcher
```

### The bridge

The package adds one patcher to Max's **Extras** menu. It holds one object,
`[max_assistant.bridge standalone]`: an abstraction (`patchers/`) with the script,
`[v8 max_assistant.bridge.js]`, and the Max objects it needs around it:

- the console tap — a `[console]` whose three outlets (type, text, object name)
  are held in a `[join]` and sent to the script as one message per line, see
  [Console](#console); a second `[console @showonlyerrors 1]`, tapped the same
  way, tells which lines are errors;
- the audio meters — `[adoutput~]` (channels 1 and 2 of the audio driver's output)
  into a `[peakamp~]` and an `[average~ 480000 rms]` → `[snapshot~]` per channel,
  which answer only when the script bangs them, and a `[dspstate~]`, which reports
  audio on/off and the sampling rate whenever audio is switched.

The script serves `POST /command` over HTTP on the first free port from 7474 to
7493 of `127.0.0.1` (Max 9.2's `require("http")`). A command is JSON,
`{ type, ...params }`; the reply is `{ ok: true, ...result }` or
`{ ok: false, error }`. **Every command is answered at once**: Max drops a request
that is not answered in the turn that read it. What takes time — a measurement,
switching audio, a patch opening — is therefore several commands, and the server
waits in between. The patch is read live for each command
(`Patcher.apply` + `Maxobj.patchcords`); all the bridge does between commands is
to look, every 150 ms, which windows are open and which one is in front.

One bridge serves at a time: one that starts closes the server of the one before it
and writes `.bridge.json`; one that stops writes `null` there, if the file is still
its own. A bridge embedded in another patch therefore takes over when that patch is
opened, and none serves once it is closed: the Extras patcher does not take back by
itself.

### The contract

`src/shared/bridge-contract.ts` has the params and the result of every command, and
`BRIDGE_VERSION`; server and bridge are both compiled against it. The bridge writes
the version to `.bridge.json`, and the server sends nothing to a bridge of another
one: the error says which of the two is older. Raise `BRIDGE_VERSION` when the
contract changes. There is no support for older forms.

Paths cross the wire the way Max gives them (`Macintosh HD:/Users/…`); the server
translates.

### The server

MCP TypeScript SDK v2 (`@modelcontextprotocol/server`) + `zod` v4, built into one
file of plain Node code: it runs under the Node inside Max (22.18 in Max 9.2.2) or any
other from 22.13 on. `serveStdio` serves both 2025-11-25 clients (Claude Desktop and Code today)
and stateless 2026-07-28 clients. The rules for using the tools are sent as the
server's `instructions`, so every client gets them.

- **Which bridge.** The server reads the file named by `MAX_BRIDGE_INFO`, or
  `.bridge.json` in its own package folder when the variable is not set. The Claude
  Desktop extension and the Claude Code plugin set it to
  `~/Documents/Max 9/Packages/max_assistant/.bridge.json`, so they need the package
  installed there: `install_bridge` does it, see
  [Installing the bridge](#installing-the-bridge).
- **Which Node.** The Claude Code plugin starts the server with `sh code/mcp-server.sh`:
  under the `node` on `PATH`, or when there is none of 22.13 or later, under the one inside
  Max. It writes nothing to stdout, which is the server's. Claude Desktop brings a Node of
  its own.
- **The token** every command carries is in `.bridge-token` beside it. The server
  makes it at the first command (Max's `[v8]` has no secure random numbers); the
  bridge only reads it, anew for every request.
- **Errors** are tool results with `isError: true` and a hint for the model; a search
  that finds nothing is not one. An argument a tool does not have is refused.
- **A command fails in one of three ways**, and the error says which: nobody listens
  at the port (nothing happened); no answer within 10 s; the connection broke before
  the answer. After the last two the command may have run, so the agent is told to
  read the patch before it repeats it.

## Project layout

```
src/                    by where the code runs
  shared/               what the bridge and the server have in common
    bridge-contract.ts  the commands: params, results, BRIDGE_VERSION
    patch.ts            the shape of a patch: boxes, connections by id, which patch and level
  server/               the MCP server (Node; own tsconfig.json: no Bun, no DOM)
    mcp-server.ts       entry: finds the bridge file, serves over stdio
    create-server.ts    the server: registers the groups below, over one bridge
    instructions.ts     the server `instructions`: rules for using the tools
    resources.ts        max://patch/current, max://object/{name}
    prompts.ts          build_patch, explain_patch, debug_patch
    bridge-client.ts    `Bridge`: calls it, if it is of the same version; time limit, errors
    bridge-token.ts     the token: makes .bridge-token, or reads it
    package-root.ts     the package folder: nearest ancestor with package-info.json
    package-files.ts    what is shipped of it: for the archives and install_bridge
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
      install.ts        install_bridge: this server's package → Max's Packages folder
    fake-bridge.ts      test-only: a bridge without Max, its answers typed by the contract
    test-client.ts      test-only: a client of either protocol revision, of a server in the test or in a process
  bridge/               the script in Max's [v8] (own tsconfig.json: no DOM, no Node, no Bun)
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
    location.ts         where the agent is: the patch it saw last, the level in it (subpatchers)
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
  build-licenses.ts     write THIRD_PARTY_LICENSES.txt
  build-package.ts      pack the Max package into dist/
  build-mcpb.ts         pack the Claude Desktop extension into dist/
  release.ts            shared by the packers and check-node.ts: one version, checked
  check-node.ts         start the built server under Node and ask it for its tools
.github/workflows/      CI, release on a tag
code/mcp-server.js      built — the MCP server for any client
code/mcp-server.sh      starts it under the first Node that will do (Claude Code plugin)
javascript/max_assistant.bridge.js  built — loaded by [v8] (Max finds it by name on its search path)
THIRD_PARTY_LICENSES.txt  built — the licenses of the libraries inlined in the server
patchers/max_assistant.bridge.maxpat  the bridge abstraction
extras/                 the patcher listed in Max's Extras menu
package-info.json       Max Package manifest
manifest.json           MCP Bundle manifest (Claude Desktop extension)
.claude-plugin/         Claude Code plugin + marketplace manifests
skills/max-setup/       plugin skill: installation, updates, repair
skills/max-project/     plugin skill: rules for developing the files of a Max project
.mcp.json               the server of this clone, for Claude Code sessions in it
reference/              local copies of the Max PDFs (gitignored)
.bridge.json            runtime: bridge port + version (gitignored)
.bridge-token           runtime: the token, made by the MCP server (gitignored)
```

The repository *is* the Max package: Max uses `extras/`, `patchers/`, `javascript/`
and `package-info.json`. Do not put documentation into `docs/`: in a package Max
keeps reference pages there.

Cycling '74's PDFs (User Guide, JS API, Node for Max, Live Object Model) are not
distributed here: Cycling '74 does not allow reproducing them. The documentation is
in Max itself and at <https://docs.cycling74.com>.

## Building and checking

Needs [Bun](https://bun.sh), in the version `packageManager` in `package.json` names:
another one may build other files. `bun install`, then edit `src/` and run
`bun run build`.

The three built files are in git, so the package runs without a build step; commit
them with the change of `src/` they come from, or after it.

| Command                 | Purpose                                                     |
| ----------------------- | ----------------------------------------------------------- |
| `bun run build`         | `build:bridge`, then `build:mcp`                            |
| `bun run build:bridge`  | `src/bridge/bridge.ts` → `javascript/max_assistant.bridge.js` (IIFE for `[v8]`) |
| `bun run build:mcp`     | `src/server/mcp-server.ts` → `code/mcp-server.js` (for Node), and `THIRD_PARTY_LICENSES.txt` |
| `bun run build:package` | `build`, then `dist/max_assistant-<version>.zip`: the Max package without the sources, a Claude Code plugin too (needs `zip`) |
| `bun run build:mcpb`    | `build:mcp`, then `dist/max_assistant-<version>.mcpb`: the Claude Desktop extension (an MCP Bundle: `manifest.json` + the Max package, with the built server) |
| `bun run typecheck`     | all three [configurations](#conventions)                    |
| `bun run check`         | biome: lint, format and import order, with fixes (`lint`, `format`: one of them) |
| `bun test`              | the tests; those that read Max's reference pages are skipped without Max |
| `bun run knip`          | unused files, exports and dependencies                      |
| `bun run check:node`    | start the built server under the `node` on `PATH`, `initialize` and `tools/list` |
| `bun run ci`            | everything CI does, see below                               |
| `bun run link:max`      | symlink the repo into `~/Documents/Max 9/Packages` (Windows: a junction) |
| `bun run mcp`           | start the MCP server from source (normally the client starts the built one) |

`bun outdated` is not part of any of them.

**Licenses.** `THIRD_PARTY_LICENSES.txt` is collected from `node_modules`, for the
libraries inlined in the server. The MCP SDK has libraries inlined itself (ajv and
others) without their texts: that is why `ajv`, `ajv-formats` and `content-type` are
devDependencies. The build stops when a text is missing.

**Versions.** `package-info.json`, `manifest.json` and `.claude-plugin/plugin.json`
have to name the same version. The server tells its clients that of
`package-info.json` at the time of `build:mcp`. `BRIDGE_VERSION` is a number of its
own, but when it has changed since the last release tag, the version of the package
has to be raised too: Claude Code updates a plugin only when its version changes, and
the two halves would not match. `check:node` and the packing of both archives fail
otherwise. Push both only with the tag of the release, see [below](#ci-and-releases).

### CI and releases

`bun run ci` is typecheck, `biome check` without fixes, tests, knip, a build that must
give the built files as they are in git (commit or stage them first), `check:node`,
and both archives. `.github/workflows/ci.yml` runs it on every push and pull request,
on macOS without Max, under Node 22.13.0, the oldest the server supports.

To release: raise the version in the three manifests, `bun run build`, commit, and push
a tag `v<version>`. `.github/workflows/release.yml` runs CI, then makes a GitHub
Release with the `.zip` and the `.mcpb`. A tag that does not name the version of
`package-info.json` is refused.

Push the commit that raises `BRIDGE_VERSION` and the version of the package together
with its tag (`git push origin main v<version>`), not before: the plugin installed from
GitHub is what `main` has, the bridge of most users is that of the last archive. Pushed
alone, the new version gives them a server that refuses the newest bridge there is to
download.

The archives take `README.md` along, but not this file: links from there to here
have to be absolute.

## Working with a live Max

- `bun run build:bridge` rewrites `javascript/max_assistant.bridge.js`, and **`[v8]`
  reloads it at once** (`autowatch = 1`). The reloaded script has forgotten the
  target, what the agent saw last, the ids and the console log, and refuses edits until a
  patcher window of Max has been in front or a patch was chosen. It starts a new HTTP
  server and writes `.bridge.json` again; the token stays the same. After a change of
  `BRIDGE_VERSION` the running MCP servers refuse to talk to it until they are
  restarted.
- **`patchers/max_assistant.bridge.maxpat`**: Max reloads the open instances when the
  file is saved. Do not save it while Max has a window the bridge made itself (the
  "assistant work" patcher) open: Max 9.2.1 crashed once right after such a save, in
  its own toolbar code, on a freed patcher. The cause is not proven; close that window
  and turn audio off first.
- The linked repository is what the user's Max runs: a build, a checkout or a pull acts
  on it at once.

## Conventions

- **TypeScript is as strict as it gets** (`tsconfig.json`: `strict`,
  `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`,
  `noPropertyAccessFromIndexSignature`, unused locals/parameters are errors).
- **No optional properties, no `undefined`.** A value that may be absent is
  `T | null`, and every field is always present — in our types, in function parameters
  and on the bridge wire. Foreign input is converted at its boundary: `convertMaxpat`
  (.maxpat files), tool arguments (zod schema → handler defaults), Max's JavaScript API
  in the bridge (`src/bridge/max.d.ts` says what Max returns — `null`, 0 / 1; the
  modules that read it convert).
- **Three runtimes, three type-checks**, all of the same strictness. `src/bridge` runs
  in Max's `[v8]`: no DOM, no Node, no Bun, but Max's globals (`File`, `post`, `max`…).
  `src/server` runs under Node: the types are those of 22.13. Scripts and tests run
  under Bun and are checked by the root `tsconfig.json`, with the modules they import.
- **The server is Node code**: the typecheck and `bun run check:node` see to it.
- **The bridge is compiled against the contract**: its command table
  (`src/bridge/commands.ts`) is typed by `BridgeCommands`, so a command, a param or a
  result the contract changes fails `tsc` until the bridge follows.
- **Bridge tests**: modules that do not touch Max are tested directly, the others as the
  built script, in a fake Max (`fake-max.ts`).
- **One shape per concept**: a patchcord is `{ from, outlet, to, inlet }`, a patch
  `{ title, path }`, a place in it `level`, everywhere (tools, bridge, snapshots).

## The tools

| Tool | Hints | Purpose |
| ---- | ----- | ------- |
| `get_patch_context` | read-only | live patch: `patch {title, path}`, `level` (subpatchers entered), `objects` (id, maxclass, text, rect [x,y,w,h], `subpatcher: true` for a `[p name]` box, `selected: true`), `selection` (ids), `connections {from, outlet, to, inlet}` by id, `warnings` |
| `get_object_connections(id)` | read-only | one object, with its `inputs` and `outputs`, and the `patch` and `level` it is on |
| `get_console(after?, errors_only?, limit?)` | read-only | the last `limit` (50) Max console lines `{seq, kind: error \| message, source, text}`, `skipped` (how many older ones were left out) and `next`, the cursor to pass as `after` |
| `measure_audio(seconds?)` | read-only | meter channels 1 and 2 of the audio output for `seconds` (0.2–5, default 1): `dsp`, `seconds`, per channel `{channel, peak, rms, peak_dbfs, rms_dbfs}`, `findings` (audio off, silent, clipping, one channel silent) |
| `set_audio(on)` | write | turn Max's audio on or off; answers `dsp`, the state read back |
| `list_patches` | read-only | open `patches {title, path, target}`; `path` is the file (`null`: never saved), `target` marks the one being edited |
| `select_patch(title)` | write | lock edits to the patch with this title; `null` follows the focused window again. The level becomes the top one |
| `open_subpatcher(id)` / `close_subpatcher` | write | go into a `[p name]` box / up one level; answers with that level |
| `get_project_files` | read-only | `patch {title, path, unsaved}`, `project` (the `.maxproj` or `null`), `abstractions [{path, unsaved}]`, `scripts [{object, file, path, patcher, running}]`: files on disk |
| `open_patch(path)` | write | open a `.maxpat` in Max and lock edits to it. Answers `{patch, already_open}`, `true` when it was only chosen. Starts the patch |
| `save_patch` | destructive | overwrite the patch's file with what Max has. Answers `{patch, saved}`: `true` once the file has changed, `false` when Max had no unsaved edits and the file was left alone |
| `reload_patch` | destructive, not idempotent | close the patch and open it from its file, to start all of it anew. Answers `{patch}` |
| `restart_script(path)` | destructive, not idempotent | node.script: stop and start its process; js, v8, jsui, v8ui: read the file and compile. Answers `{path, boxes, running}` |
| `search_objects(query, limit?)` | read-only | find objects by function: `results [{name, category, digest, tags, seealso}]`; without a match it is empty and a `hint` says what to try |
| `get_object_docs(name, item?)` | read-only | compact reference (inlets, outlets, args, messages, attributes as one-liners, ~10× smaller than the XML); `item` → full text of one message/attribute (e.g. `filtergraph~` `mode` list) |
| `get_object_help(name, tab?)` | read-only | one tab of the help patch as objects (with their number of `inlets` and `outlets`) + connections, its name in `tab`, all of them in `tabs`; without `tab` the first one with patchcords |
| `search_guide(query, limit?)` | read-only | the User Guide (FTS4): `results [{path, title, description, snippet}]`, with a `hint` as above |
| `read_guide(path, focus?)` | read-only | one page of it, long ones cut to 8000 characters around `focus` |
| `create_objects(objects?, connections?)` | write | boxes `{text, box?, name?, x?, y?}` + cords; `box`: object / message / comment. Answers `objects [{name, id}]`, `connected` and `failed {objects: [{name, error}], connections: [{from, outlet, to, inlet, error}]}` |
| `connect_objects(from, outlet, to, inlet)` | write | add a patchcord |
| `disconnect_objects(from, outlet, to, inlet)` | destructive | remove a patchcord |
| `delete_object(id)` | destructive | remove a box and its patchcords |
| `install_bridge` | destructive | copy the Max package of this server into the user's Packages folder. Answers `{result: installed \| updated \| current, from, version, path, next}`; `from` is the version that was there or `null`, `next` what the user has to do in Max. Needs no bridge |

Every edit answers with the `patch` and the `level` it went to, and with `warnings`
when there are any: signal feedback loops without a delay ("infinite recursion") and
invalid (`jbogus`) objects.

**Resources.** `max://patch/current` — the live patch, an error when the bridge does
not answer. `max://object/{name}` — compact reference page; `name` autocompletes, and
is percent-encoded like any part of a URI (`%~` is `%25~`). An unknown object is the
protocol's "resource not found" error.

**Prompts.** `build_patch(description)`, `explain_patch`, `debug_patch`.

### Creating and connecting

- **Boxes as typed.** Max itself reads the text of an object, so `scale 0 127 0. 1.`,
  quotes and attributes mean what they mean when a user types them. The content of a
  message or a comment stays as it was written, commas, `;` and `$1` included. Only one
  that starts with `@` goes in as atoms, where `1.` becomes `1`. Without `box`, the word
  `message`, `msg` or `comment` in front, alone or before a space, says the kind of box
  and is left out; with `box`, the whole text is the content.
- **Items that fail do not stop the rest** of a `create_objects`: they are in `failed`. A
  patchcord that names a box which was not created fails too, also when a box of the
  level has that name as its id.
- **Layout.** A box without `x` / `y` goes below what is on the level: a row per step of
  the signal flow, left to right within a row.
- **Ids** are the `varname`, or `obj-<n>` for a box without one. A new box gets a varname:
  its `name`, in letters, digits and `_`, or without one the kind of box, with a number
  added when that is taken. An `obj-<n>` is never given twice, nor when a box of the level
  is named so: an old id finds nothing instead of another object.
- **Connections are not checked up front**: `[v8]` can't read port counts, and the
  reference pages are wrong for objects whose ports depend on their arguments (`pack`,
  `route`, `trigger`). Max is asked to connect and the bridge verifies the cord. When it
  is refused and both objects exist, the error carries `ports`: `outlets` of the source
  class and `inlets` of the destination class (`id`, `type`, `digest` from the reference
  page) and a `note` that these are the documented defaults.
- **An edit marks the patch as modified** (`dirty`) when it changed something: it counts
  as `unsaved`, and Max asks before the user closes the window.

### Object names

The reference pages and help patches are files, and many are not called what the object
is: `*~` is in `times~`. So the server looks a name up in the pages themselves, then as
a file name, then in the mappings Max reads at launch (`max objectfile t trigger;` in
the `init` folders of Max and its packages): `t` gives the page of `trigger`, `list.len`
that of `zl.len`. The answer has the name of the page. What these files do not say, the
server does not know.

- Pages are read from `docs`, help patches from `help`, mappings from `init`: of Max, of
  the packages inside Max, and of those in the user's and the shared `Max 9` folder. All
  of it is read once, at the first use (0.1 s): restart the server after installing a
  package.
- The operators of gen and RNBO patchers are left out: they are no objects of a Max
  patch, and many are named like one.
- The examples of a help patch are in its tabs; its top level has little more than a
  header. A help patch without tabs is shown as it is, `tab: null`.

### Files

The agent edits the code of a project — `.js`, `.mjs`, and `.maxpat` files too — with
its own file tools. The server adds what those cannot do: say which files the open
patch consists of, and make the running Max take a change. What Max does with the files
is under [Files on disk](#files-on-disk).

- **`get_project_files`** goes through the whole patch from its top level. A patcher with
  a file of its own (abstraction, bpatcher, poly~) is listed once however often it is
  loaded; a `[p name]` belongs to the file around it. `scripts` are the boxes that run a
  file: js, v8 and node.script (first argument), jsui and v8ui (attribute `filename`);
  the codebox objects and `jstrigger` have none. Files inside Max.app are left out.
- **`path` of a script** is a finding, not a report: Max does not say which file a box
  has loaded. The server looks where Max documents that it looks: the folder of the
  patch, the folder of the patcher file the box is in, the project (the nearest
  `.maxproj` up the folders and the files it lists), and last where the bridge itself
  finds the name on the search path. `null` when that gives no file.
- **`unsaved`** has to be checked *before* a `.maxpat` is written; the agent is told so.
- **`open_patch` waits 5 s for the window**, and so does `reload_patch`. When it is not
  seen, the error says that the patch is most likely open and shows up when the user is
  back at Max, and that `open_patch` is not to be repeated. If it is, the bridge does
  not ask Max again, until the window was seen or the user was back at Max: Max would
  open a second copy.
- **`save_patch`** touches the file only when `unsaved` is true for the patch itself. It
  saves the patch, not the abstractions inside it, and not a patch that never had a file:
  Max would open a dialog. It waits 3 s for the file to change, and then another 1.5 s
  before it answers, because Max misses a change made to the file right after its own
  save.
- **`reload_patch`** restarts the whole patch, `loadbang` included, and leaves the target
  locked to it, at the top level, with new ids. It is refused while the patch, or a
  patcher file inside it, is unsaved — the bridge looks in the same turn in which it
  closes the patch. When the patch closed and was not seen open again, the error names
  the file.
- **`restart_script`** compiles js, v8, jsui and v8ui with the full path of the file. A
  node.script is stopped, whatever `running` says, and started with the arguments in the
  box's `args` attribute; those a patch sends itself (`script start …`) are unknown to
  the bridge. It succeeds when the process still runs 0.7 s after it came up. Every box
  that runs the file is restarted, in every instance of an abstraction, except that only
  one instance of a poly~ is seen. A module that a script imports is not a script box:
  restart the script that imports it.
- With a bridge embedded in the patch only `get_project_files`, `save_patch` and
  `restart_script` work.

### Console

`get_console` reads the log the bridge keeps of the abstraction's `[console]`: the last
500 lines. A new `[console]` first gets what the Max console already holds. A line
reaches the script as one message, `console_line <type> <object name> <text>`.

The tap must not feed on itself: a message the `[v8]` cannot take — the script does not
compile, a handler is missing or throws — makes Max print an error line, and that line,
delivered, would print the next one, without end (seen: thousands of lines a second). So
the abstraction never delivers a line whose object name is `v8`: `[console]` sends type,
then text, then name (right to left), the `[join]` that holds them sends the line only
when a name arrives, and `[route v8 …]` keeps that name away from it. The script takes no
part in this, so it holds when the script is broken.

What is lost, for good:

- **Everything a `[v8]` object prints** — JavaScript errors and `post()` of any `[v8]`
  in any patch, the bridge's own lines, and a `[print v8]`.
- Lines of an object named `bang`, `set` or `triggers` (a `[print set]`): `[join]` would
  take such a name as a command.
- The text, not the line, when it starts with the word `bang` or `separator`
  (`print: bang` is logged with an empty text): `[tosymbol]`, which makes the text one
  symbol, would take it as a command.
- The text is rebuilt from Max atoms, not copied: commas and quotes are gone, numbers are
  reformatted (`0.5` → `0.5000`), 2048 characters at most.
- Lines printed while the script is broken or reloading.

### Installing the bridge

The server is always shipped inside a whole Max package — the plugin, the `.zip` and the
`.mcpb` alike — so `install_bridge` copies the one it is part of (`packageRoot`) to
`Packages/max_assistant` in the user's `Max 9` folder. What belongs to the package is
listed in `src/server/package-files.ts`, for the archives too.

- **File by file.** Only files that differ are replaced, so Max does not load the others
  again. All others in the folder stay: `.bridge.json`, `.bridge-token`, the user's own. A
  file that a new version no longer has stays, too.
- **Prepared outside `Packages`**, in a temporary folder beside it, then renamed into place:
  a new package as a whole folder, an update file by file, `package-info.json` and the
  bridge script last. When a rename fails, the files replaced before are put back. When the
  server is killed in between, the old bridge script is still there, and the next call
  finishes the update.
- **Refused**, with nothing changed: the destination is a link (`bun run link:max`) or a git
  repository with other files than the server's, is no Max Assistant package, or is newer
  than the server; the server's own package is not complete; there is no `Max 9` folder.
- It never starts or quits Max: `next` says what to ask the user for.

### Audio

`measure_audio` reads the abstraction's meters; it never turns audio on. `[peakamp~]`
reports, when banged, the largest absolute sample since its last report; `[average~]` in
`rms` mode is set to a window of `seconds × sampling rate` samples and read through
`[snapshot~]`. The server sends the bridge command twice, `seconds` apart: the first
starts the reading, the second returns it. dBFS values (`20·log10`, `null` for silence)
and the findings are computed in `src/server/tools/audio.ts`. With audio off the answer
comes at once: `dsp: false`, zeros.

`set_audio` sends `; dsp start` / `; dsp stop` — Max's global audio switch — and then
asks the bridge for the state until `[dspstate~]` has reported the change (about 0.1 s;
it gives up after 2 s and answers with the state it found).

- **Channels 1 and 2 of the physical output only** — what `[adoutput~]` gives by default,
  after Max's I/O mapping. Other channels are not measured, and neither is anything that
  does not reach the audio output.
- **Level only.** Peak and RMS say that there is signal and how loud it is, nothing about
  pitch, timbre or whether it is the intended sound.
- It measures everything Max plays, not one patch. Above 96 kHz the RMS window is shorter
  than 5 s (the meter holds 480000 samples); the answer's `seconds` says how long it was.
- One measurement at a time: a second client measuring meanwhile restarts the meters, and
  so does switching audio. The measurement that was cut short fails and has to be
  repeated.

## The patch that is edited

**Standalone** — `[max_assistant.bridge standalone]` typed straight into a top-level
patch, as in the Extras patcher: the most recently focused *other* patcher window. A
patch that hosts a bridge is never a target: every bridge registers its host with the
others.

- When no patch was chosen or focused yet, commands that need one are refused and name
  the open patches. Only when there is none, the first edit opens a new "assistant work"
  patcher; its window is shown without bringing Max to the front.
- `select_patch` locks the target, so focusing other windows doesn't change it; `null`
  follows focus again. `open_patch` opens a file and locks the target to it; it is also
  the way to choose between two patches of the same title.
- **The target never moves to another patch by itself.** When it is closed, every
  command that needs it is refused and names it; when its file is open again, work goes
  on. Only the user, by going to another window while nothing is locked, or the agent,
  with `select_patch` or `open_patch`, changes it.
- **An edit does not follow the user to another patch unnoticed.** The ids the agent knows
  may be there too, as the bridge gives the same names in every patch. So it remembers
  which patch the agent saw last: that of the last snapshot, or the one it chose since.
  When the target is another one, the next edit, `open_subpatcher` or `close_subpatcher`
  does nothing and fails with the names of both; the one after it goes through. At the top
  level `get_patch_context` does not fail: it shows the new patch, which the agent has seen
  from then on. An agent that has seen no patch yet is not refused.
- With Max in front the bridge sees all windows. In the background it starts from its own
  window and from every patch it knew before that is still open, and walks to the back. A
  patch opened in the background is missing, until the user clicks Max, only when its
  window is in front of all of these.

**Embedded** — `[max_assistant.bridge]` typed into a patch, or the Extras patcher loaded
in a `bpatcher`: that patch. The box hosting the bridge is hidden from the agent and
can't be deleted or connected by it. `select_patch` is an error here. (A bare
`[v8 max_assistant.bridge.js]` is no substitute: in the patch itself it does not serve —
nor does the abstraction's own file, opened as a patch — and inside a subpatcher it can't
read the console, measure audio or switch it.)

**The level.** Inside the target the agent works on one level at a time: the patch itself,
or a subpatcher it entered with `open_subpatcher`. Every snapshot, and the answer to every
edit, says where that is: `patch`, and `level`, the subpatcher names from the top. Only
`[p name]` boxes can be entered: an abstraction or a bpatcher loads a file, and editing
one instance would silently differ from the file. The location starts at the top level
again when another patch is chosen. When the subpatcher is deleted, or is not in the file
Max read again, or the target changes while the agent is inside, the next command that
reads or edits the level fails once instead of landing on the wrong one. In a file read
again the subpatcher is known by the `varname` of its box, or without one by its place
and its name.

## What Max does

What the bridge relies on. Seen in Max 9.2.2 on macOS, not documented by Cycling '74.

### Files on disk

- **Max takes a changed `.maxpat` by itself**, about 1.3 s after it was written: the open
  patch, and an abstraction loaded in one. All its boxes are new then — ids and the text
  of message boxes the bridge remembered are gone — and its node.script processes start
  again. It stays the target. `loadbang` did not fire (tried once).
- **The file wins over unsaved edits.** Max replaces them with what is on disk without
  asking and prints "unsaved changes can be restored by using Undo Revert".
- **A patch is marked as modified without an edit.** When the script of a node.script box
  changes on disk, Max marks the patcher that holds the box; so it does for a v8 with
  `autowatch = 1`, not for js and jsui. `@watch 0` does not prevent it;
  `"textfile": {"autowatch": 0}` in the box of a node.script, in the `.maxpat`, does.
- **`; max openfile` opens a second copy** of a patch that is open already. With the
  screen locked Max shows a new window only when the next one opens.
- **After its own save Max misses a change** made to the file at once (at 0 s; at 1 s it
  takes it), and its next save would overwrite that change.
- `[thispatcher]`'s `write` saves a patch that has a file without asking. After `wclose`
  the window is out of the list in the same turn.
- **`compile` needs the full path**: alone, v8 and v8ui compile the old text again, and js
  and jsui look for the file by its name and may not find it.
- **`running` can be wrong.** A box saved with its autostart twice — `@autostart 1` in its
  text and as an attribute — starts two processes; one fails, and `running` can be false
  while the other one runs. Restarting the script puts that right.
- Why a node.script failed, node says at the right outlet of the box only, not in the
  console.

### Patchers and boxes

- **`===` tells patches and boxes apart** within one `[v8]`: Max gives the same `Maxobj`
  and the same `Patcher` every time, however it is reached. Between two `[v8]`s it never
  holds, and an object put into a `Global` is no longer `===` itself in the script that
  did it: of patches, the `Global` the bridges share holds data only.
- When Max reads the file of an open patch again, the `Patcher` stays and all its boxes are
  others; of an abstraction inside a patch the `Patcher` is another one, too.
- `max.frontpatcher` is `null` in the background, and Max's list of windows can only be
  walked from a window to the back.
- A new `Patcher` has no window on screen. The `front` message gives it one and leaves Max
  in the background, but later, and at Max's own size.
- Asking a closed `Patcher` anything prints 14 lines of errors in the console.
- `boxtext` is empty for message boxes, so the bridge remembers the text it wrote, until
  Max reads the patch from its file again; hand-typed message boxes show an empty `text`.
- `newdefault` with the whole text of an object reads it as typed; a message or a comment
  takes its content through `@text`, but not one that starts with `@`.
- A new box has no height until it is drawn. A `flonum` created by script is an integer
  number box.
- Max silently ignores a patchcord to a port that does not exist.

## Safety

The model acts on text it did not write (a patch, the console, a guide page), so the MCP
server refuses to create object boxes that run arbitrary code inside Max
(`src/server/code-objects.ts`): `js`, `jsui`, `v8`, `v8ui`, `v8.codebox`, `jstrigger`
(JavaScript), `node.script`, `node.codebox` (a Node.js process), `mxj`, `mxj~` (Java),
`jit.gl.lua` (Lua), and `newobj` and `newex`, whose `@text` can name any of these: in Max
9.2.2 `newex @text "js x.js"` makes a js box and runs the file. Any other object is refused
with the attribute `@jspainterfile`, a JavaScript file that draws the box. `create_objects`
fails that box only. The error asks the user to add the object by hand.

**With `MAX_ALLOW_SCRIPTS`** (`1` or `true` in the environment of the server; where to set
it is in the [README](README.md#script-boxes)) `node.script` and `v8` are created too, the
others are not, when

- the patch is saved, and the first argument is the plain name of a script: `.js`, `.mjs`
  or `.cjs` for node.script; `.js`, which may be left out, for v8;
- the file is beside the patch or listed in its `.maxproj`, and is, links resolved, in the
  project folder: that of the nearest `.maxproj` up the folders, without one that of the
  patch;
- the attributes are among `args`, `autostart`, `defer`, `restart`, `watch` (node.script),
  `parameter_enable`, `parameter_mappable` (v8). Others could start another program or
  file (`node_bin_path`, `options`);
- there are no quotes, backslashes, commas or semicolons in the box, hence no file name
  with spaces.

This keeps the code in files of the project, where the user can read it. It does not judge
the code: the agent writes such a file with its own tools, creates the box, and
`@autostart 1` runs it at once — node.script with all the rights of the user. Not closed
either:

- **Messages to the box**: `script npm install …`, `read` or `compile` with another file,
  an attribute (`node_bin_path …`).
- **A file of the same name on Max's search path.** Max decides which file a name means and
  does not say which one it took. The check looks where Max documents that it looks first:
  beside the patch and in the project.
- **Changes after the check**: of the file, and of the `.maxproj`, which draws the bounds
  and which the agent can write too.
- **The patch.** The script is checked against the project of the patch the user is in at
  that moment. When the user goes to another one before the box is created, the creation is
  refused only if the agent has seen a patch before. A locked target (`select_patch`)
  prevents it.

Without the switch it is a check on the class name of a new box and on one attribute,
nothing more. Not covered in either case:

- **Messages.** The model can write any text into a message box (also `; max …` messages to
  Max itself). It is sent only when the box is triggered — by a click, or by an object
  connected to it, which the model can create too.
- **Abstractions, subpatchers and externals** are not inspected: a patcher file or a
  third-party external (for example a `shell` object, which Max does not ship) is created
  like any other object, whatever it contains.
- **Code objects already in the patch** can be connected to and sent messages.
- **Files.** `open_patch` opens any `.maxpat` on the disk, and with it runs whatever it
  contains; `reload_patch` and `restart_script` run what is in the files now. What may be
  written into them is up to the agent's own file tools and their permissions. A `.maxpat`
  written by any tool [acts on the running patch](#files-on-disk); the server can only say so.
- **`save_patch` keeps no copy** of the file it overwrites.
- **What the agent is only told**: to announce an interruption of a running patch and
  `set_audio(on: true)`, to keep levels low and to switch audio off again. Nothing enforces
  that.
- **`jweb`** (JavaScript in a web page, not in Max) and the expression languages (`expr`,
  `gen`, shaders) are allowed.
- **The bridge itself** accepts any command that comes with the token; the refusal lives in
  the MCP server. The token is in `.bridge-token`, which only its owner can read (mode 600):
  it keeps out other users of the computer and web pages, but not the programs you run —
  whatever can read your files can control the bridge. On Windows mode 600 has no effect:
  there the access rights of the folder decide who can read the file.

## Not verified

- **The `.mcpb` in Claude Desktop**: built and validated by the packer of
  `@anthropic-ai/mcpb` only.
- **The Claude Code plugin in a live session**: its manifests are validated, and it was
  installed from the package folder.
- **`install_bridge` with a running Max**: tested on temporary folders only. That `[v8]`
  reloads a script that was renamed into place, as it does one that was written, is assumed.
- **CI on GitHub**: the workflows never ran there; `bun run ci` runs locally.
- **Edits by hand and `unsaved`**: whether every edit the user makes marks the patch as
  modified.
- **Scripts inside a poly~**, and audio started for one window only (`startwindow`).
- **Windows**: neither the bridge nor the server was ever run there. The server looks where
  Max's User Guide says things are:
  - the `Max 9` folder of the user, `%HOMEDRIVE%%HOMEPATH%\Documents\Max 9`, and that of all
    users, `%HOMEDRIVE%\ProgramData\Max 9`;
  - Max's own files in the `resources` folder next to `Max.exe`, in
    `\Program Files\Cycling '74\Max 9`. The guide does not say on which drive — taken to be
    the one of the home folder — nor what is inside `resources`: taken to be what is there on
    macOS. Nor does it say where the Node inside Max is.
