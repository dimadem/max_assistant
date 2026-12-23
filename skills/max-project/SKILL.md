---
name: max-project
description: Rules for developing a Max project as files on disk (Max 9.2+) - the .maxproj, .maxpat files edited as text, .js and .mjs scripts for [v8] and [node.script]. Use when creating or editing those files, splitting a project into abstractions, choosing between v8 and node.script, or preparing a project for both macOS and Windows or for an installation that runs unattended.
---

# Developing a Max project

How to use the `max-msp` tools is in the server's own rules; this is about the files.
*Measured* means seen in Max 9.2.2 on macOS, not documented by Cycling '74. The project's own
conventions come first.

## Layout

- `patchers/` for the main patch, with its abstractions in a subfolder; `code/` for scripts with
  their `package.json`; `data/`, `media/`.
- Turn off "Keep Project Folder Organized" (`"autoorganize": 0` in the `.maxproj`). Otherwise Max
  sorts files by type and takes `package.json` away from its script.
- Give every file a name of its own, unlike any other file or Max object: Max looks files up by
  bare name. No second `index.js`.
- List a new file in the `.maxproj` under `contents`; the Project window and `get_project_files` go
  by that list. Copy the shape of the entries around it; the path is the folder, from the root:
  `"code": { "fetch.mjs": { "kind": "javascript", "local": 1, "singleton": { "projectrelativepath": "./code" } } }`.
- Max saves an open project by itself, so a hand edit of the `.maxproj` may be lost: edit it while
  the project is closed, or have the user add the file in the Project window.
- The project has to be open in Max before a patch of it is: a patch opened directly does not get
  the project's search path.

## Modules

- One abstraction, one job: commands come in through its inlets, results leave through its outlets,
  and the parent patch connects modules to each other.
- `send` / `receive` names are global to everything open in Max, other projects included. Shared
  name: `<module>.<what>`. Private to one instance: `#0_<what>` (`#0` is replaced only at the start
  of a word); in a Live device `---<what>`.
- Several `receive` objects of one name get a message in no defined order. Where order matters, use
  patchcords and `trigger`.
- A module's `loadbang` fires before its parent's, so it cannot count on what that one sets up.
- Inlets are numbered by their position from left to right. Moving one inside the abstraction
  rewires every patch that uses it.

## node.script or v8

| | `[node.script]` | `[v8]` |
| --- | --- | --- |
| Runs | in its own process, asynchronously | inside Max, in the low-priority thread |
| For | network, files, npm, other programs | patcher scripting, Jitter, Live API, small logic |
| Modules | `.mjs`: `import maxAPI from "max-api"` (Max supplies it, never install it) | `require` of CommonJS files, no `import` |
| Input | `maxAPI.addHandler("name", …)` | a function called like the message |
| Missing | patcher, Jitter and Live APIs | `setTimeout` (use `Task`), the DOM |

- New code goes into `v8` / `v8ui`; `js` / `jsui` run the old engine. Exact timing belongs in Max
  objects, in neither of the two.
- v8: top-level code runs before the object has outlets; send the first output from `loadbang()`.
  A message can call any global function: set `helper.local = 1` on those not meant for it.
- node.script is ready for messages once `loadend success` has left its right outlet. Let the script
  ask for its settings when it starts; do not send them from a `loadbang`.
- `@args` counts only together with `@autostart 1`. A script started by a message gets the arguments
  that message carries: `script start 9000 debug`. `restart_script` starts it with those of `@args`,
  so prefer `@autostart 1 @args …`.
- Catch expected errors in the script. When it crashes right after each start, Max gives up after
  five restarts, and it stays down until `script start`.
- Run `node --check` on a script before Max gets it. `max-api` exists only inside Max: keep what you
  want to test in modules that do not import it.

## Errors you would not see

- stdout, stderr and the reason why a node.script did not start leave through its right outlet, not
  to the console. Connect that outlet to `[print <name>]`, and `get_console` has them.
  `maxAPI.post()` writes to the console directly.
- Nothing a `[v8]` prints, errors included, reaches `get_console`. Send its status through an outlet
  to `[print <name>]` (not named `v8`, `bang`, `set` or `triggers`); when it stays silent, ask the
  user what the Max console says.

## Order of edits (measured)

1. Look at `unsaved` before the first write of any kind, not only of a `.maxpat`. Writing the script
   of a node.script, or of a v8 with `autowatch = 1`, marks the patcher around the box as modified:
   you can no longer tell the user's edits from this mark, and `reload_patch` refuses. `save_patch`
   clears it for the patch, not for an abstraction. `"textfile": { "autowatch": 0 }` in the box of a
   node.script prevents it; `@watch 0` does not.
2. Write scripts first, then abstractions, then the patch that uses them, each file once and
   complete: Max reads a `.maxpat` about 1.3 s after the write and starts its node.script anew.
3. A changed script needs `restart_script`, unless the box has `@watch 1` or the script
   `autowatch = 1`. For an imported module, restart the script that imports it.
4. When Max read a patch again, `loadbang` did not fire (tried once). If the change depends on it,
   use `reload_patch`.
5. Write `autostart` in one place: in the box's `text` and in `saved_object_attributes` together it
   starts two processes. Keep the second.

## Writing a .maxpat by hand

The format is not documented; this holds for the patchers that ship with Max.

```json
{ "patcher": { "fileversion": 1, "classnamespace": "box", "rect": [100, 100, 640, 480],
  "boxes": [
    { "box": { "id": "obj-1", "maxclass": "message", "text": "1 10, 0 500", "patching_rect": [30, 30, 80, 22],
      "numinlets": 2, "numoutlets": 1, "outlettype": [""] } },
    { "box": { "id": "obj-2", "maxclass": "newobj", "text": "print a", "patching_rect": [30, 80, 50, 22],
      "numinlets": 1, "numoutlets": 0 } } ],
  "lines": [ { "patchline": { "source": ["obj-1", 0], "destination": ["obj-2", 0] } } ] } }
```

- An object typed by name is `newobj` with its `text`; message, comment, toggle and other interface
  objects have a `maxclass` of their own. `outlettype` has one entry per outlet.
- `id` is unique within its patcher, and a line joins two boxes of the same patcher.
- An abstraction or a `p` has as many inlets and outlets as `inlet` / `outlet` objects inside; those
  carry `index`, from 1, left to right. Change them, and correct every box that loads the file.
- Cords from one outlet fire from right to left, by where their targets are, so moving a box can
  change what a patch does. Make the order explicit with `trigger`.
- Change only what you came for, keep keys you do not know, and parse the JSON before you write it.
  For an unfamiliar box, copy one that Max has saved.

## Secrets

- No keys in a `.maxpat` (message boxes and `@args` are saved as plain text), in a `send` (every open
  patch can receive it) or in the console, which `get_console` hands to an agent.
- The node.script that needs a key reads it from a file outside the project, which the user fills in:
  an archive of the project takes its files along.

## macOS and Windows

- In Node: `path.join`, `os.homedir()`, `process.platform`, no literal `~/Library/…`. In Max:
  `Patcher:/…` and `Project:/…` instead of absolute paths.
- Send paths to Max with `/`: a backslash is an escape character there.
- An external needs its `.mxo` (macOS) and its `.mxe64` (Windows).
- Movies play through `avf` on macOS and `viddll` on Windows by default, and `viddll` reads more
  formats; `@engine viddll` works on both.

## A running installation

- Prepare and check all files first, agree on the moment with the user, then write them.
- A changed abstraction changes in every patch that has it open, and a test copy opened in the same
  Max shares its `send` names with the running one.
- Leave `@watch` and `autowatch` off: with them every save goes live.
