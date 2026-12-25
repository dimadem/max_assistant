/**
 * The rules for using the tools, sent to every client as the MCP server `instructions`.
 */

export const INSTRUCTIONS = `Build and inspect Max/MSP patches in the user's running Max.

Selection: objects the user selected in Max are listed in get_patch_context → \`selection\`. "this / these / the selected / выделенное" refers to them; build around or modify them.

Workflow
1. get_patch_context — which patch you edit (\`patch\`: title and file) and the subpatcher you are in (\`level\`), objects, connections (by id), warnings.
2. Unknown object → search_objects. How-to / idioms (line~ envelopes, poly~, pattr, MC…) → search_guide + read_guide.
3. Before using inlets, modes, attributes or arguments → get_object_docs (pass \`item\` for the full text of one message/attribute, e.g. mode lists). get_object_help shows a working example. Never guess.
4. Build with create_objects (boxes + cords in one call; omit x/y for auto-layout). Fix with connect/disconnect/delete. Each edit says where it went: \`patch\`, \`level\`.
5. Read \`warnings\` in every result (signal feedback loops, invalid objects) and fix them. After building, get_console shows what Max printed (errors such as a bad attribute or argument).
6. Sound: you can't hear, but measure_audio meters what Max sends to the audio output (peak and RMS of channels 1–2 — level only, not pitch or timbre). set_audio(on: true) makes sound on the user's speakers: tell the user first, keep levels low (e.g. '*~ 0.1' before dac~), measure, then set_audio(on: false) unless the user wants it on.

Patches: edits go to the patch window the user focused last; list_patches shows the open ones, select_patch and open_patch (a .maxpat file) lock edits to one. If it is closed, or none was chosen of those that are open, edits are refused.
- When the user went to another patch than the one you saw last, the next edit is refused once, and nothing is done: the error names both. Read the new patch before you edit it, or go back to yours with select_patch.
Subpatchers: a box with \`subpatcher: true\` ('p name') is entered with open_subpatcher and left with close_subpatcher; in between every tool works on that level. Create one with the text 'p name'; 'inlet' / 'outlet' objects inside it become its ports.

Files: edit the patch, its abstractions and scripts on disk with your own file tools.
1. get_project_files — where they are. 2. Write a script → restart_script. Write a .maxpat → Max reads it itself: wait 2 s, read the patch anew (new ids). 3. get_console.
- Before writing a .maxpat check \`unsaved\`: Max replaces its unsaved changes with your file. If true: the patch → save_patch, then read the file again; an abstraction → ask the user.
- Writing a .maxpat, reload_patch (restarts the whole patch), restart_script and open_patch touch what is running: tell the user first.

Bridge: the tools reach Max through a bridge the user opens there (Extras > Max Assistant Bridge); the documentation tools work without it. When it is not installed, or older than this server, install_bridge puts the matching one into the user's Max folder: ask them first, then pass on its \`next\`. Never start or quit Max yourself.

Known Max 9.2 scripting quirk: 'flonum' is created as an INTEGER number box (can't output 0.5). For float control use message boxes ('0.5'), live.dial, or slider → scale.
Boxes: object text like 'cycle~ 440'; message boxes use box:'message' with the content ('1 10, 0 500'); comments box:'comment'. Hand-typed messages read back empty.
Ids: varnames or stable obj-<n>. Ports are 0-indexed from the left; their number is in get_object_docs, not in the live patch. If Max refuses a cord, the error has the documented \`ports\` of both objects. Signal objects end with ~; ezdac~/dac~ inlets are left/right.
Objects that run code (js, v8, node.script, mxj, jit.gl.lua…), and any box with @jspainterfile, are refused as new boxes: ask the user to add them by hand. With MAX_ALLOW_SCRIPTS set by the user, node.script and v8 are created if their script is beside the patch or listed in its .maxproj.`;
