import { expect, test } from "bun:test";
import type { AudioLevel } from "../../shared/bridge-contract.ts";
import { audioReport, dbfs } from "./audio.ts";

const SILENT: AudioLevel = { peak: 0, rms: 0 };
const TONE: AudioLevel = { peak: 0.1, rms: 0.0707 };

const measured = (left: AudioLevel, right: AudioLevel) =>
	audioReport({ metering: true, dsp: true, seconds: 1, channels: [left, right] });

test("dbfs: full scale is 0, a tenth is -20, silence is null and not -Infinity", () => {
	expect(dbfs(1)).toBe(0);
	expect(dbfs(0.1)).toBe(-20);
	expect(dbfs(0.001)).toBe(-60);
	expect(dbfs(0.5)).toBe(-6);
	expect(dbfs(2)).toBe(6);
	expect(dbfs(0)).toBeNull();
});

test("a signal on both channels: numbers, dBFS and no findings", () => {
	expect(measured(TONE, TONE)).toEqual({
		dsp: true,
		seconds: 1,
		channels: [
			{ channel: 1, peak: 0.1, rms: 0.0707, peak_dbfs: -20, rms_dbfs: -23 },
			{ channel: 2, peak: 0.1, rms: 0.0707, peak_dbfs: -20, rms_dbfs: -23 },
		],
		findings: [],
	});
});

test("audio off is the only finding, whatever the levels", () => {
	const report = audioReport({ metering: true, dsp: false, seconds: 0, channels: [SILENT, SILENT] });
	expect(report?.findings).toEqual(["Audio is off: nothing was measured. Turn it on with set_audio."]);
	expect(report?.channels[0]).toEqual({ channel: 1, peak: 0, rms: 0, peak_dbfs: null, rms_dbfs: null });
});

test("audio on and nothing on either channel is silent", () => {
	expect(measured(SILENT, SILENT)?.findings).toEqual(["Silent: no signal reached the audio output."]);
});

test("one silent channel is named", () => {
	expect(measured(TONE, SILENT)?.findings).toEqual(["Channel 2 is silent while another is not."]);
	expect(measured(SILENT, TONE)?.findings).toEqual(["Channel 1 is silent while another is not."]);
});

test("clipping starts at a peak of exactly 1.0 and names the channel", () => {
	expect(measured({ peak: 0.999, rms: 0.7 }, TONE)?.findings).toEqual([]);
	expect(measured({ peak: 1, rms: 0.7 }, TONE)?.findings).toEqual([
		"Clipping: channel 1 peaks at or above 1.0 (0 dBFS).",
	]);
	expect(measured({ peak: 1.5, rms: 1 }, SILENT)?.findings).toEqual([
		"Clipping: channel 1 peaks at or above 1.0 (0 dBFS).",
		"Channel 2 is silent while another is not.",
	]);
});

test("no meters connected → null, whatever the bridge sent", () => {
	expect(audioReport({ metering: false, dsp: false, seconds: 0, channels: [SILENT, SILENT] })).toBeNull();
});
