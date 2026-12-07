/**
 * MCP prompts: ready-made requests to build, explain or debug the current patch.
 */

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const userPrompt = (text: string) => ({
	messages: [{ role: "user" as const, content: { type: "text" as const, text } }],
});

export function registerPrompts(server: McpServer): void {
	server.registerPrompt(
		"build_patch",
		{
			title: "Build a patch",
			description: "Build something in the current Max patch",
			argsSchema: z.object({ description: z.string().describe("What to build, e.g. 'a 3-band EQ on adc~'") }),
		},
		({ description }) =>
			userPrompt(
				`In my current Max patch, build: ${description}\n\nRead the patch first, look up every object you're unsure about (search_objects / get_object_docs / search_guide), build it with create_patch_fragment, fix all warnings, then tell me how to test it.`,
			),
	);

	server.registerPrompt(
		"explain_patch",
		{ title: "Explain this patch", description: "Explain what the current Max patch does" },
		() =>
			userPrompt(
				"Explain what my current Max patch does: signal/message flow from inputs to outputs, the role of each part, and anything that looks unfinished. Use get_patch_context and get_object_docs where needed.",
			),
	);

	server.registerPrompt(
		"debug_patch",
		{ title: "Find problems", description: "Find and fix problems in the current Max patch" },
		() =>
			userPrompt(
				"Find problems in my current Max patch: warnings, invalid objects, unconnected inlets that need input, wrong inlet usage, gain staging (e.g. a *~ multiplied by 0), missing ezdac~/dac~. List them, then fix the clear ones and ask before anything ambiguous.",
			),
	);
}
