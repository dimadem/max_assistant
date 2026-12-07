import { expect, test } from "bun:test";
import { isOver, windowSamples } from "./audio-window.ts";

test("the window is the time asked for, in samples", () => {
	expect(windowSamples(1, 48000)).toBe(48000);
	expect(windowSamples(0.3, 44100)).toBe(13230);
});

test("a measurement lasts between 0.2 and 5 seconds", () => {
	expect(windowSamples(0.01, 48000)).toBe(9600);
	expect(windowSamples(60, 48000)).toBe(240000);
});

test("the window never exceeds what the meter holds: 5 s up to 96 kHz, less above", () => {
	expect(windowSamples(5, 96000)).toBe(480000);
	expect(windowSamples(5, 192000)).toBe(480000);
	expect(windowSamples(5, 192000) / 192000).toBe(2.5);
});

test("a reading counts once its whole window has passed", () => {
	const reading = { at: 1000, seconds: 0.3 };
	expect(isOver(reading, 1299)).toBe(false);
	expect(isOver(reading, 1300)).toBe(true);
	expect(isOver(reading, 5000)).toBe(true);
});
