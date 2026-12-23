/**
 * The rules for using the tools, sent to every client as the MCP server `instructions`.
 */

export const INSTRUCTIONS = `Build and inspect Max/MSP patches in the user's running Max.

Selection: objects the user selected in Max are listed in get_patch_context → \`selection\`. "this / these / the selected / выделенное" refers to them; build around or modify them.

Workflow
1. get_patch_context — which patch you edit (\`patch\`) and the subpatcher you are in (\`path\`), objects, connections (by id), warnings.
2. Unknown object → search_objects. How-to / idioms (line~ envelopes, poly~, pattr, MC…) → search_guide + read_guide.
3. Before using inlets, modes, attributes or arguments → get_object_docs (pass \`item\` for the full text of one message/attribute, e.g. mode lists). get_object_help shows a working example. Never guess.
4. Build with create_patch_fragment (many boxes + cords in one call; omit x/y for auto-layout below existing objects). Fix with connect/disconnect/delete.
5. Read \`warnings\` in every result (signal feedback loops, invalid objects) and fix them. After building, get_console shows what Max printed (errors such as a bad attribute or argument).
6. Sound: you can't hear, but measure_audio meters what Max sends to the audio output (peak and RMS of channels 1–2 — level only, not pitch or timbre). set_audio(on: true) makes sound on the user's speakers: tell the user first, keep levels low (e.g. '*~ 0.1' before dac~), measure, then set_audio(on: false) unless the user wants it on.

Patches: edits go to the patch window the user focused last; list_patches shows the open ones, select_patch locks edits to one, open_patch opens a .maxpat file and locks edits to it.
Subpatchers: a box with \`subpatcher: true\` ('p name') is entered with open_subpatcher and left with close_subpatcher; in between every tool works on that level. Create one with the text 'p name'; 'inlet' / 'outlet' objects inside it become its ports.

Files: a patch on disk, its abstractions and its scripts you can also edit with your own file tools.
1. get_project_files — where they are. 2. Edit the file. 3. A script → restart_script; a .maxpat → reload_patch. 4. get_console.
- Unsaved edits in Max come first: with \`unsaved: true\` do not edit that .maxpat on disk; save_patch before you edit the file, never after (Max's unsaved edits overwrite the file).
- reload_patch, restart_script and open_patch act on what is running, maybe a live installation: tell the user before you call them.

Known Max 9.2 scripting quirk: 'flonum' is created as an INTEGER number box (can't output 0.5). For float control use message boxes ('0.5'), live.dial, or slider → scale.
Boxes: object text like 'cycle~ 440'; message boxes use box:'message' with the literal content ('1 10, 0 500'); comments box:'comment'. Hand-typed message boxes read back with empty text.
Ids: varnames or stable obj-<n>. Ports are 0-indexed from the left; the live patch doesn't expose port counts, so take them from get_object_docs. Every patchcord is verified: if Max refused one, the error carries the documented \`ports\` of the two objects. Signal objects end with ~; ezdac~/dac~ inlets are left/right.
Objects that run code (js, v8, node.script, mxj, jit.gl.lua…) are refused as new boxes: ask the user to add them by hand.`;
