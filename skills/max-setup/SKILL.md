---
name: max-setup
description: Install, update and repair Max Assistant, the link between the `max-msp` tools and Cycling '74 Max. Use when there are no `max-msp` tools, when one of them says that the Max bridge is not running, does not answer or is of another version than the MCP server, or when the user asks to connect to Max, or to install or update Max Assistant.
---

# Setting up Max Assistant

Max Assistant has two halves: the MCP server with the `max-msp` tools, which this plugin starts, and
the bridge inside Max, which comes with the Max Assistant package. They work together only when both
are of the same version. This skill covers what has to be true on the user's machine; how to use the
tools is in the rules the server sends.

## Install

Needs macOS (Windows is not tested) and Max 9.2 or later, started at least once.

1. Tell the user that the bridge goes into `Documents/Max 9/Packages/max_assistant` and get their
   agreement. Have them save their patches if Max is running.
2. Call `install_bridge`.
3. Pass on its `next`: after a first install the user restarts Max once and opens
   **Extras > Max Assistant Bridge**. They open it themselves whenever they want to work with you, and
   it must stay open meanwhile. Never start or quit Max yourself.
4. When they say it is open, call `list_patches` to check the connection.

If it refuses, its error says why and what to do. Do not copy, move or delete the package yourself.

## Another version

"Nothing was sent to Max" with two version numbers: the error says which half is older.

- **The bridge**: `install_bridge`, as above; then the user closes and reopens
  **Extras > Max Assistant Bridge**.
- **The server**: `claude plugin marketplace update max-assistant`, then
  `claude plugin update max-assistant@max-assistant`, then a new session.

## The bridge is not running

The server is fine but cannot reach Max. Do not retry in a loop; ask the user to check, in this order:

1. Max is running and **Extras > Max Assistant Bridge** is open.
2. The Extras menu has that entry at all. If not, install the bridge as above; if it was installed
   just now, Max has to be restarted.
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

The server did not start: have the user run `/mcp` to see its status. It runs under the `node` on
`PATH` if that is 22.13 or later, otherwise under the one inside `/Applications/Max.app`. With neither,
the user has to install Node or Max 9.2.
