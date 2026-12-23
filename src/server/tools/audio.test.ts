import { describe, expect, test } from "bun:test";
import type { AudioLevel } from "../../shared/bridge-contract.ts";
import { fakeBridge } from "../fake-bridge.ts";
import { answered, failure } from "../test-client.ts";
import { audioReport, dbfs, measureAudio, setAudio } from "./audio.ts";

const SILENT: AudioLevel = { peak: 0, rms: 0 };
const TONE: AudioLevel = { peak: 0.1, rms: 0.0707 };

const measured = (left: AudioLevel, right: AudioLevel) =>
	audioReport({ dsp: true, seconds: 1, channels: [left, right] });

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
	const report = audioReport({ dsp: false, seconds: 0, channels: [SILENT, SILENT] });
	expect(report.findings).toEqual(["Audio is off: nothing was measured. Turn it on with set_audio."]);
	expect(report.channels[0]).toEqual({ channel: 1, peak: 0, rms: 0, peak_dbfs: null, rms_dbfs: null });
});

test("audio on and nothing on either channel is silent", () => {
	expect(measured(SILENT, SILENT).findings).toEqual(["Silent: no signal reached the audio output."]);
});

test("one silent channel is named", () => {
	expect(measured(TONE, SILENT).findings).toEqual(["Channel 2 is silent while another is not."]);
	expect(measured(SILENT, TONE).findings).toEqual(["Channel 1 is silent while another is not."]);
});

test("clipping starts at a peak of exactly 1.0 and names the channel", () => {
	expect(measured({ peak: 0.999, rms: 0.7 }, TONE).findings).toEqual([]);
	expect(measured({ peak: 1, rms: 0.7 }, TONE).findings).toEqual([
		"Clipping: channel 1 peaks at or above 1.0 (0 dBFS).",
	]);
	expect(measured({ peak: 1.5, rms: 1 }, SILENT).findings).toEqual([
		"Clipping: channel 1 peaks at or above 1.0 (0 dBFS).",
		"Channel 2 is silent while another is not.",
	]);
});

describe("the tools", () => {
	/** A bridge whose audio is on from the start, or not. */
	function start(dsp: boolean) {
		const audio = { dsp, reading: false, cut: false, switchesAfter: 0 };
		const bridge = fakeBridge({
			measure_audio({ seconds }) {
				const read = audio.dsp && audio.reading && !audio.cut;
				audio.reading = audio.dsp;
				return {
					ok: true,
					dsp: audio.dsp,
					seconds: read ? seconds : 0,
					channels: read ? [TONE, TONE] : [SILENT, SILENT],
				};
			},
			get_audio() {
				if (audio.switchesAfter > 0 && --audio.switchesAfter === 0) audio.dsp = !audio.dsp;
				return { ok: true, dsp: audio.dsp };
			},
			set_audio() {
				audio.switchesAfter = 2;
				return { ok: true };
			},
		});
		const pauses: number[] = [];
		return { audio, bridge, pauses, pause: async (ms: number) => pauses.push(ms) };
	}
	const NO_METERS = { ok: false, error: "This bridge can't measure audio" } as const;

	test("measure_audio starts a reading, waits for the time asked for, and reads it", async () => {
		const { bridge, pauses, pause } = start(true);
		expect(answered(await measureAudio(bridge, 0.5, pause))).toMatchObject({ dsp: true, seconds: 0.5, findings: [] });
		expect([bridge.seen, pauses]).toEqual([
			[
				{ type: "measure_audio", params: { seconds: 0.5 } },
				{ type: "measure_audio", params: { seconds: 0.5 } },
			],
			[500],
		]);
	});

	test("measure_audio fails when the reading it started was not the one it got", async () => {
		const { audio, bridge, pause } = start(true);
		audio.cut = true;
		expect(failure(await measureAudio(bridge, 1, pause))).toContain("cut short");
	});

	test("measure_audio answers at once when audio is off", async () => {
		const { bridge, pauses, pause } = start(false);
		expect(answered(await measureAudio(bridge, 5, pause))).toMatchObject({ dsp: false, seconds: 0 });
		expect([bridge.types(), pauses]).toEqual([["measure_audio"], []]);
	});

	test("set_audio asks Max, waits for the switch and answers with the state reached", async () => {
		const { bridge, pauses, pause } = start(false);
		expect(answered(await setAudio(bridge, true, pause))).toEqual({ dsp: true });
		expect(bridge.types()).toEqual(["get_audio", "set_audio", "get_audio", "get_audio"]);
		expect([bridge.seen[1]?.params, pauses]).toEqual([{ on: true }, [100, 100]]);
	});

	test("set_audio gives up after 2 s and answers with the state it found", async () => {
		const { pauses, pause } = start(true);
		const stuck = fakeBridge({ get_audio: () => ({ ok: true, dsp: true }), set_audio: () => ({ ok: true }) });
		expect(answered(await setAudio(stuck, false, pause))).toEqual({ dsp: true });
		expect(pauses).toEqual(Array(20).fill(100));
	});

	test("set_audio leaves audio alone when it is already in the state asked for", async () => {
		const { bridge, pause } = start(true);
		expect(answered(await setAudio(bridge, true, pause))).toEqual({ dsp: true });
		expect(bridge.types()).toEqual(["get_audio"]);
	});

	test("both pass on that the bridge has no meters, and switch nothing", async () => {
		const { pause } = start(true);
		const bare = fakeBridge({ measure_audio: () => NO_METERS, get_audio: () => NO_METERS });
		expect(failure(await measureAudio(bare, 1, pause))).toBe(NO_METERS.error);
		expect(failure(await setAudio(bare, true, pause))).toBe(NO_METERS.error);
		expect(bare.types()).toEqual(["measure_audio", "get_audio"]);
	});
});
