/**
 * The time window of one measure_audio reading. No Max API here.
 */

const MEASURE_SECONDS = { min: 0.2, max: 5 };
/** Samples [average~] holds: 5 s up to 96 kHz, less above */
const RMS_WINDOW = 480000;

/** A reading in progress: when it started (ms) and how long its RMS window is. */
export interface Reading {
	at: number;
	seconds: number;
}

/** The RMS window, in samples, for a reading asked to last `seconds`: within what a measurement may last and the meter holds. */
export function windowSamples(seconds: number, sampleRate: number): number {
	const asked = Math.min(Math.max(seconds, MEASURE_SECONDS.min), MEASURE_SECONDS.max);
	return Math.min(Math.round(asked * sampleRate), RMS_WINDOW);
}

/** Whether the RMS window of `reading` lies wholly before `at` (ms): only then does the meter hold that reading. */
export function isOver(reading: Reading, at: number): boolean {
	return at - reading.at >= reading.seconds * 1000;
}
