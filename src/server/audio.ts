/**
 * What the meters of the bridge measured, as the measure_audio tool shows it.
 */

import type { AudioLevel, BridgeCommands } from "../shared/bridge-contract.ts";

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

/** `null` when the bridge has no meters to read from. */
export function audioReport(result: BridgeCommands["measure_audio"]["result"]): AudioReport | null {
	if (!result.metering) return null;
	const channels = result.channels.map((level, i) => ({
		channel: i + 1,
		peak: level.peak,
		rms: level.rms,
		peak_dbfs: dbfs(level.peak),
		rms_dbfs: dbfs(level.rms),
	}));
	return { dsp: result.dsp, seconds: result.seconds, channels, findings: findings(result.dsp, channels) };
}
