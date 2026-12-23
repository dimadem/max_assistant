---
name: max-patching
description: Set up and troubleshoot the connection to Cycling '74 Max before reading or editing a Max/MSP patch. Use when the user asks to build, change, explain or debug a Max patch (.maxpat, Max for Live device, MSP/Jitter/gen patching), or when a max-msp tool reports that the Max bridge is not running.
---

# Working with Max patches

The patch is read and edited live through the `max-msp` MCP server that this
plugin starts. The server sends its own usage rules when it connects; follow
those. This skill only covers what has to be true on the user's machine.

## Prerequisites

- macOS (Windows is not tested), Max 9.2 or later, and `node` 22.13 or later on
  `PATH` (it runs the server).
- The Max Assistant package installed in Max, at
  `~/Documents/Max 9/Packages/max_assistant`: the folder from
  `max_assistant-<version>.zip` of the repository's GitHub Releases, or, from a
  clone with Bun, `bun run link:max`. Then restart Max (packages load at launch).
- In Max: **Extras > Max Assistant Bridge** open. It must stay open while you
  work.

## If the bridge is not running

A patch tool that answers "The Max bridge is not running" means the server is
fine but cannot reach Max. Do not retry in a loop; ask the user to check, in
this order:

1. Max is running and **Extras > Max Assistant Bridge** is open.
2. The Extras menu has that entry at all. If not, the package is not installed
   or Max was not restarted after installing it.
3. No other bridge took the connection over. `.bridge.json` belongs to the
   bridge that started last — for example one embedded in another open patch
   (`[max_assistant.bridge http]`) — and nothing answers once that one is
   closed. Close and reopen **Max Assistant Bridge** to make it the last.

Then call the tool again. The documentation tools (object search, reference,
help patches, User Guide) read Max's own files and keep working without the
bridge.

## If the bridge does not answer

"The Max bridge did not answer within 10 s" and "The connection to the Max
bridge broke" mean that the command was sent, and may have run. Ask the user to
look at Max: it may be busy or showing a dialog. Then read the patch before you
repeat an edit, or it may be there twice.

## If there are no tools

If no `max-msp` tools exist at all, the server did not start: have the user run
`/mcp` to see its status, and check that `node --version` is 22.13 or later.
Without Node on `PATH` the server can run under the one inside Max: the README
of the repository has the command (Usage > Claude Code > By hand).
