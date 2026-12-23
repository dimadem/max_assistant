---
name: max-setup
description: Install, update and repair Max Assistant, the link between the `max-msp` tools and Cycling '74 Max. Use when there are no `max-msp` tools, when one of them says that the Max bridge is not running, does not answer or is of another version than the MCP server, or when the user asks to install or update Max Assistant.
---

# Setting up Max Assistant

Max Assistant has two halves: the MCP server with the `max-msp` tools, which this plugin starts, and
the bridge inside Max, which comes with the Max Assistant package. They work together only when both
are of the same version. This skill covers what has to be true on the user's machine; how to use the
tools is in the rules the server sends.

## Install

- macOS (Windows is not tested), Max 9.2 or later, and `node` 22.13 or later on `PATH` (it runs the
  server).
- The package, as the folder `~/Documents/Max 9/Packages/max_assistant`: unpacked from
  `max_assistant-<version>.zip` of the
  [Releases](https://github.com/dimadem/max_assistant/releases), or, from a clone with Bun, linked
  by `bun run link:max`. Then restart Max: packages load at launch.
- In Max: **Extras > Max Assistant Bridge** open. It must stay open while you work.
- The plugin, best from that same folder: server and bridge are then always of one version.

  ```bash
  claude plugin marketplace add ~/"Documents/Max 9/Packages/max_assistant"
  claude plugin install max-assistant@max-assistant
  ```

  This also moves a plugin that was installed from GitHub over to the folder. Restart the session.

## Another version

"Nothing was sent to Max" with two version numbers: the error says which half is older.

- **The bridge**: put the folder of the newest release in place of the old one, restart Max and open
  **Extras > Max Assistant Bridge** again.
- **The server**: a plugin installed from the package folder needs only a new session. One from
  GitHub: `claude plugin marketplace update max-assistant`, then
  `claude plugin update max-assistant@max-assistant`, then a new session.

## The bridge is not running

The server is fine but cannot reach Max. Do not retry in a loop; ask the user to check, in this order:

1. Max is running and **Extras > Max Assistant Bridge** is open.
2. The Extras menu has that entry at all. If not, the package is not installed or Max was not
   restarted after installing it.
3. No other bridge took the connection over. The bridge that started last serves — for example one
   embedded in another patch (`[max_assistant.bridge]`) — and none does once that one is closed.
   Close and reopen **Max Assistant Bridge** to make it the last.

Then call the tool again. The documentation tools (object search, reference, help patches, User
Guide) read Max's own files and work without the bridge.

## The bridge does not answer

"The Max bridge did not answer within 10 s" and "The connection to the Max bridge broke" mean that
the command was sent, and may have run. Ask the user to look at Max: it may be busy or showing a
dialog. Then read the patch before you repeat an edit, or it may be there twice.

## There are no tools

The server did not start: have the user run `/mcp` to see its status, and check that
`node --version` is 22.13 or later. Without Node on `PATH` the server can run under the one inside
Max: the README in the package has the command (Connect your agent > Claude Code, "By hand").
