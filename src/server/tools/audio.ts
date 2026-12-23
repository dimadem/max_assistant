/**
 * The audio tools: meter what Max sends to the audio output, and switch audio
 * on or off.
 */

import { setTimeout as sleep } from "node:timers/promises";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AudioLevel, BridgeCommands } from "../../shared/bridge-contract.ts";
import type { Bridge } from "../bridge-client.ts";
import { fail, json, READ, WRITE } from "./tool.ts";

const CUT_SHORT =
	"The measurement was cut short: audio was switched, or another client used the meters, before it was over. Measure again.";
// Max turns audio on or off about 0.1 s after it is asked (Max 9.2): how long set_audio waits for it.
const AUDIO_SWITCH = { tries: 20, everyMs: 100 } as const;

interface ChannelReport extends AudioLevel {
	/** Physical output channel of the audio driver, from 1 */
	channel: number;
	/** `null`: silence has no level in dB */
	peak_dbfs: number | null;
	rms_dbfs: number | null;
}

interface AudioReport {
	dsp: boolean;
	seconds: number;
	channels: ChannelReport[];
	findings: string[];
}

/** Linear amplitude → dB relative to full scale (1.0), to one decimal; `null` for silence. */
export function dbfs(amplitude: number): number | null {
	return amplitude > 0 ? Math.round(200 * Math.log10(amplitude)) / 10 : null;
}

function findings(dsp: boolean, channels: ChannelReport[]): string[] {
	if (!dsp) return ["Audio is off: nothing was measured. Turn it on with set_audio."];
	const silent = channels.filter((c) => c.peak === 0);
	if (silent.length === channels.length) return ["Silent: no signal reached the audio output."];
	return [
		...channels.filter((c) => c.peak >= 1).map((c) => `Clipping: channel ${c.channel} peaks at or above 1.0 (0 dBFS).`),
		...silent.map((c) => `Channel ${c.channel} is silent while another is not.`),
	];
}

export function audioReport(result: BridgeCommands["measure_audio"]["result"]): AudioReport {
	const channels = result.channels.map((level, i) => ({
		channel: i + 1,
		peak: level.peak,
		rms: level.rms,
		peak_dbfs: dbfs(level.peak),
		rms_dbfs: dbfs(level.rms),
	}));
	return { dsp: result.dsp, seconds: result.seconds, channels, findings: findings(result.dsp, channels) };
}

/** Waits so many milliseconds; a test does not. */
type Pause = (ms: number) => Promise<unknown>;

export async function measureAudio(bridge: Bridge, seconds: number, pause: Pause): Promise<CallToolResult> {
	// The bridge answers at once: the first call starts the reading, the second reads it.
	let reply = await bridge.call("measure_audio", { seconds });
	if (reply.ok && reply.dsp) {
		await pause(seconds * 1000);
		reply = await bridge.call("measure_audio", { seconds });
		if (reply.ok && reply.dsp && reply.seconds === 0) return fail(CUT_SHORT, null);
	}
	return reply.ok ? json(audioReport(reply)) : fail(reply.error, null);
}

export async function setAudio(bridge: Bridge, on: boolean, pause: Pause): Promise<CallToolResult> {
	let state = await bridge.call("get_audio", {});
	if (state.ok && state.dsp !== on) {
		const asked = await bridge.call("set_audio", { on });
		if (!asked.ok) return fail(asked.error, null);
		for (let i = 0; i < AUDIO_SWITCH.tries && state.ok && state.dsp !== on; i++) {
			await pause(AUDIO_SWITCH.everyMs);
			state = await bridge.call("get_audio", {});
		}
	}
	return state.ok ? json({ dsp: state.dsp }) : fail(state.error, null);
}

export function registerAudioTools(server: McpServer, bridge: Bridge): void {
	server.registerTool(
		"measure_audio",
		{
			title: "Measure audio output",
			description:
				"Meter what Max sends to channels 1 and 2 of the audio output for `seconds`: per channel `peak` and `rms` (linear, 1.0 = full scale) with `peak_dbfs` / `rms_dbfs` (null = silence), `dsp` (false: audio is off, nothing measured) and `findings` (audio off, silent, clipping, one channel silent). Level only: it says nothing about pitch or timbre. Never turns audio on — see set_audio.",
			inputSchema: z.strictObject({ seconds: z.number().min(0.2).max(5).default(1).describe("How long to measure") }),
			annotations: READ,
		},
		async ({ seconds }) => measureAudio(bridge, seconds, sleep),
	);

	server.registerTool(
		"set_audio",
		{
			title: "Audio on/off",
			description:
				"Turn Max's audio (DSP) on or off; returns `dsp`, the state Max is in afterwards. Turning it on makes sound on the user's speakers: tell the user first, keep levels low (e.g. '*~ 0.1' before dac~), check with measure_audio, and turn it off again unless the user wants it on.",
			inputSchema: z.strictObject({ on: z.boolean() }),
			annotations: WRITE,
		},
		async ({ on }) => setAudio(bridge, on, sleep),
	);
}
