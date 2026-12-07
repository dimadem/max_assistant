/**
 * Audio. The abstraction meters channels 1 and 2 of the audio driver's output
 * ([adoutput~]) and tells this script (Max 9.2):
 *  [dspstate~] → `audio_sr <Hz>`, `audio_dsp <0|1>` whenever audio turns on
 *    or off (about 0.1 s after `; dsp start` / `; dsp stop`), and some time
 *    after a bang — never before `message("bang")` returns. So the last
 *    report is kept, and asked for once when the script loads.
 *  [peakamp~] → `audio_peak <channel> <peak since its last report>` and
 *  [average~ 480000 rms] → [snapshot~] → `audio_rms <channel> <RMS of the
 *    last `int` samples>` answer a bang before `message("bang")` returns.
 * A command cannot wait: the HTTP server of [v8] drops a request that is not
 * answered in the turn that read it. So a measurement is two measure_audio
 * commands: each reads the meters and starts the next reading, and a reading
 * counts when its RMS window is over and audio stayed on.
 */

import type { AudioLevel } from "../shared/bridge-contract.ts";
import { isOver, type Reading, windowSamples } from "./audio-window.ts";
import type { Handlers } from "./handler.ts";
import { taps } from "./taps.ts";

const silence = (): [AudioLevel, AudioLevel] => [
	{ peak: 0, rms: 0 },
	{ peak: 0, rms: 0 },
];
let audioOn = false;
let sampleRate = 0;
let levels = silence();
let reading: Reading | null = null; // started by the last measure_audio

export function audio_dsp(on: number): void {
	audioOn = on === 1;
	reading = null;
}

export function audio_sr(hz: number): void {
	sampleRate = hz;
}

export function audio_peak(channel: number, value: number): void {
	const level = levels[channel - 1];
	if (level) level.peak = value;
}

export function audio_rms(channel: number, value: number): void {
	const level = levels[channel - 1];
	if (level) level.rms = value;
}

function bang(objs: Maxobj[]): void {
	for (const obj of objs) obj.message("bang");
}

// Asks [dspstate~] for its report. Max calls this when the abstraction has
// loaded — only then are the meters connected; a reloaded script calls it itself.
export function loadbang(): void {
	bang(taps("dspstate~"));
}

export const audioCommands: Handlers<"measure_audio" | "get_audio" | "set_audio"> = {
	measure_audio(cmd) {
		const peaks = taps("peakamp~");
		const metering = peaks.length > 0;
		levels = silence();
		if (!audioOn) return { ok: true, metering, dsp: false, seconds: 0, channels: levels };
		bang([...peaks, ...taps("snapshot~")]);
		const at = Date.now();
		const read = reading && isOver(reading, at) ? reading : null;
		const samples = windowSamples(cmd.seconds, sampleRate);
		for (const average of taps("average~")) average.message("int", samples);
		reading = { at, seconds: samples / sampleRate };
		return { ok: true, metering, dsp: true, seconds: read ? read.seconds : 0, channels: read ? levels : silence() };
	},

	get_audio() {
		return { ok: true, metering: taps("peakamp~").length > 0, dsp: audioOn };
	},

	set_audio(cmd) {
		messnamed("dsp", cmd.on ? "start" : "stop");
		return { ok: true };
	},
};
