# Max Assistant

A Max Package and an MCP server that let any MCP agent — Claude Code, Codex,
Claude Desktop — read and build patches in a running Max.

What the agent can do with it:

- **Read the patch** you are working on: objects, patchcords, what you have
  selected, and problems such as a signal loop without a delay.
- **Build in it**: create objects and patchcords, connect, disconnect, delete, go
  into subpatchers.
- **Look things up** in the documentation that comes with Max: objects by what
  they do, reference pages, help patches, the User Guide.
- **Check the result**: read the Max console, measure the level of the audio
  output, switch audio on and off.
- **Work on a project**: find the files of a patch on disk, open, save and reload
  the patch, restart its scripts.

What it builds stays unsaved in Max until you, or the agent, save the patch. How it
all works, with the list of tools, is in
[CONTRIBUTING.md](https://github.com/dimadem/max_assistant/blob/main/CONTRIBUTING.md).

## What you need

- Max 9.2 or later on macOS ([Windows](#windows) was never tested).
- An MCP client: Claude Code, Codex, Claude Desktop or another one.

Nothing else: the server runs under the Node that comes with Max or with Claude Desktop.

## Install

### Claude Code

1. Install the plugin:

   ```bash
   claude plugin marketplace add dimadem/max_assistant
   ```

   ```bash
   claude plugin install max-assistant@max-assistant
   ```

2. Start a new session and ask: **"Connect to Max."** The agent asks for your
   agreement and puts the bridge into Max's Packages folder.
3. Restart Max, once, and open **Extras > Max Assistant Bridge**.

From then on, open **Extras > Max Assistant Bridge** whenever you want to work with
the agent, and keep that window open.

### Claude Desktop

1. Download `max_assistant-….mcpb` from
   [Releases](https://github.com/dimadem/max_assistant/releases) and install it under
   Settings > Extensions > Advanced settings > Install Extension…
2. Go on with steps 2 and 3 above, in a new chat.

Not verified yet in Claude Desktop.

### Codex and other clients

These start the server from the package in Max, so the package comes first.

1. Download `max_assistant-….zip` from
   [Releases](https://github.com/dimadem/max_assistant/releases), unpack it, and move the
   folder `max_assistant` into `Documents/Max 9/Packages`.
2. Restart Max and open **Extras > Max Assistant Bridge**.
3. Add the server to your client. For Codex, run this once; it adds the server to
   `~/.codex/config.toml` (checked with Codex 0.179):

   ```bash
   cat >> ~/.codex/config.toml <<EOF

   [mcp_servers.max-msp]
   command = "/Applications/Max.app/Contents/Resources/C74/packages/Node for Max/source/bin/osx/node/node"
   args = ["$HOME/Documents/Max 9/Packages/max_assistant/code/mcp-server.js"]
   default_tools_approval_mode = "approve"
   EOF
   ```

   With the last setting Codex runs every tool of this server without asking;
   without it, it cancels the deletion of objects.

   Other MCP clients take the same command and argument. Most of them read JSON;
   put your home folder in place of `/Users/you`:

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

To run it from a clone, see
[CONTRIBUTING.md](https://github.com/dimadem/max_assistant/blob/main/CONTRIBUTING.md).

### Check that it works

Click a patch in Max, then ask the agent:

> What is in my Max patch?

It should name the title of that window and list the objects in it. If not, see
[Troubleshooting](#troubleshooting).

## Using it

### Which patch gets edited

- The patch window you clicked last. When there was none yet, the agent has to
  choose one of the open patches; when none is open, its first edit opens a new
  one, "assistant work".
- When you go to another patch while the agent works, its next edit is refused once,
  and it is told which patch you left and which you went to.
- To work elsewhere in Max meanwhile, name a patch or a `.maxpat` file to the
  agent: it locks its edits to that one, until you name another or ask it to
  follow your focus again.
- When the chosen patch is closed, edits are refused until it is open again or
  another one is chosen.
- "These objects" are the ones you have selected.
- The agent can go into a `[p name]`. An abstraction or a bpatcher is a file of its
  own and is edited as one.

To tie the agent to one patch for good, type `[max_assistant.bridge]` into it. The
agent then works on that patch only; opening, choosing and reloading patches do
not work there. The bridge that started last is the one in use, and none is once
its patch is closed: close and reopen **Extras > Max Assistant Bridge** to go back
to that one.

### Project files

The agent edits the scripts, abstractions and patches of a project on disk with
its own file tools. Max Assistant tells it where they are, and makes the running
Max take a change: it restarts a script, or reloads the patch.

### Script boxes

By default the agent cannot create an object that runs code: it asks you to add
it by hand. You can allow it `node.script` and `v8` boxes that run a script of the
patch's project. It may then run code it wrote itself, with your rights: read
[Safety](#safety) first.

- **Claude Code, plugin**: the setting **Allow project scripts**, in a session under
  `/plugin configure max-assistant@max-assistant`, or at installation:

  ```bash
  claude plugin install max-assistant@max-assistant --config allow_scripts=true
  ```

- **Codex**: the line `env = { MAX_ALLOW_SCRIPTS = "1" }` under
  `[mcp_servers.max-msp]`.
- **Claude Desktop, extension**: the switch **Allow project scripts** in its
  settings.
- **Other clients**: `"env": { "MAX_ALLOW_SCRIPTS": "1" }` next to `"args"`.

Then start a new session, or restart Claude Desktop.

## Good to know

- **A file that changes on disk wins over unsaved edits.** Max reads a changed
  `.maxpat` by itself, about a second after it was written, and replaces what you
  have not saved, without asking. Save before you let the agent edit files; to get
  back what was replaced, Max offers Undo Revert.
- **A patch can count as unsaved without an edit.** Max marks it as modified when
  the file of a node.script in it changes, or that of a v8 with `autowatch = 1`.
  The agent cannot tell this from your edits, so it asks, and reloading is
  refused until the patch is saved.
- **While the screen is locked, Max shows no new window.** A patch the agent
  opened is most likely open and appears when you are back at Max. Do not open it
  a second time: you would have two copies.
- **Reloading a patch or restarting a script interrupts what is running**, and
  audio switched on is heard on your speakers. The agent is told to announce both;
  nothing enforces that.
- **The agent does not see or hear everything.** What `[v8]` objects print does not
  reach it, and it can measure how loud channels 1 and 2 of the output are, not
  how they sound.

## Safety

- The bridge listens on your computer only (`127.0.0.1`) and takes only commands
  with a token from a file that your user alone can read. Programs you run can
  read it too.
- The refusal of [script boxes](#script-boxes) looks at new boxes, nothing more.
  The agent can still write any text into a message box, use the script objects
  that are in the patch already, and open a patch, which runs whatever is in it.
- Allowed scripts have to be files of the patch's project, where you can read
  them. Nobody checks what they do.
- Saving overwrites the file of the patch and keeps no copy: have your project
  under version control.

The whole list, with what is not closed, is in
[CONTRIBUTING.md](https://github.com/dimadem/max_assistant/blob/main/CONTRIBUTING.md#safety).

## Updating

Bridge and server have to be of one version; otherwise nothing is sent to Max, and
the error says which of the two is older.

- **Claude Code**: update the plugin, start a new session and ask the agent to update
  the bridge.

  ```bash
  claude plugin marketplace update max-assistant
  ```

  ```bash
  claude plugin update max-assistant@max-assistant
  ```

- **Claude Desktop**: install the new `.mcpb` and ask the agent to update the bridge.
- **Codex and other clients**: put the folder of the new archive in place of the old
  one and start a new session.

Then close **Extras > Max Assistant Bridge** in Max and open it again. Save your
patches first: a running Max loads the new bridge at once.

## Troubleshooting

- **"The Max bridge is not running."** Is Max running, with
  **Extras > Max Assistant Bridge** open? Without that entry in the menu, restart Max;
  if it is still missing, ask the agent to install the bridge. If the window
  is open, another bridge took over and is closed by now: close the window and
  open it again.
- **"Nothing was sent to Max", with two version numbers.** See
  [Updating](#updating).
- **"The Max bridge did not answer within 10 s."** Look at Max: it may be busy, or
  showing a dialog. The command may have run: have the agent read the patch
  before it repeats it.
- **The agent has no Max tools.** The server did not start. In Claude Code `/mcp`
  shows its state. The plugin uses your Node if it is 22.13 or later, otherwise the one
  in `/Applications/Max.app`: with Max somewhere else, install
  [Node](https://nodejs.org).
- **"Edits go to the patch …, but it is not open."** Open it again, name another
  patch, or ask the agent to follow your focus.
- **A patch is missing from the agent's list.** It was opened while Max was in the
  background: click Max once.
- **Objects of a package you just installed are not found.** Start a new session:
  the documentation is read once.

## Windows

Not tested: neither the bridge nor the server was ever run there, and the Claude Code
plugin does not work. Install it as for
[other clients](#codex-and-other-clients), with a Node 22.13 or later of your own as the
command and the path of `code\mcp-server.js` in the package. If Max is not installed in
`\Program Files\Cycling '74\Max 9`, the documentation tools find nothing.

## Names

- `max_assistant` is the Max package, and the repository.
- `max-assistant` is the Claude Code plugin.
- `max-msp` is the MCP server, as your client lists it.

## License

Copyright (C) 2026 Dima Dem. [GPL-3.0-only](LICENSE): use, change and share it;
who distributes a changed version has to offer its source under the same license.
The server contains the MCP TypeScript SDK, the libraries inlined in it, and zod;
their licenses are in [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt).
