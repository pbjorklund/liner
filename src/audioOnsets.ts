// The decoder resamples before analysis. A 32 ms window resolves the low
// end of a drum attack; 5 ms hops keep the clock independent of frame rate.
export const sampleRate = 16000;
const size = 512,
  hop = 80,
  bins = size / 2;
const window = Float64Array.from(
  { length: size },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size),
);
const cos = Float64Array.from({ length: bins }, (_, i) =>
  Math.cos((2 * Math.PI * i) / size),
);
const sin = Float64Array.from(
  { length: bins },
  (_, i) => -Math.sin((2 * Math.PI * i) / size),
);
const reverse = Uint16Array.from({ length: size }, (_, i) => {
  let result = 0;
  for (let bit = 1; bit < size; bit *= 2)
    result = result * 2 + Number(!!(i & bit));
  return result;
});

// Radix-2 Fourier transform, in-place on reusable work buffers. Combine
// channel powers, not waveforms: an out-of-phase transient must not cancel.
function spectrum(
  channel: Float32Array,
  start: number,
  real: Float64Array,
  imag: Float64Array,
  power: Float64Array,
) {
  imag.fill(0);
  for (let k = 0; k < size; k++)
    real[reverse[k]] = (channel[start + k] ?? 0) * window[k];
  for (let half = 1; half < size; half *= 2) {
    const stride = bins / half;
    for (let first = 0; first < size; first += half * 2) {
      for (let j = 0; j < half; j++) {
        const a = first + j,
          b = a + half,
          index = j * stride;
        const r = real[b] * cos[index] - imag[b] * sin[index];
        const i = real[b] * sin[index] + imag[b] * cos[index];
        real[b] = real[a] - r;
        imag[b] = imag[a] - i;
        real[a] += r;
        imag[a] += i;
      }
    }
  }
  for (let k = 1; k < bins; k++) power[k] += real[k] ** 2 + imag[k] ** 2;
}

// Positive spectral flux against a neighbourhood maximum two hops back.
// This discounts sustained notes moving slightly between frequency bins.
function novelty(channels: Float32Array[]) {
  const length = Math.ceil(channels[0].length / hop);
  const real = new Float64Array(size),
    imag = new Float64Array(size),
    power = new Float64Array(bins);
  const history = [new Float64Array(bins + 1), new Float64Array(bins + 1)];
  const flux = new Float64Array(length),
    bass = new Float64Array(length);
  for (let frame = 0; frame < length; frame++) {
    power.fill(0);
    for (const channel of channels)
      spectrum(channel, frame * hop - size / 2, real, imag, power);
    const last = history[frame % 2];
    let left = 0;
    for (let bin = 1; bin < bins; bin++) {
      const level = Math.log1p((100 * power[bin]) / channels.length);
      const rise = Math.max(
        0,
        level - Math.max(left, last[bin], last[bin + 1]),
      );
      // Weight octaves equally instead of letting hi-hats dominate by bin count.
      flux[frame] += rise / bin;
      if (bin <= 6) bass[frame] += rise / bin;
      left = last[bin];
      last[bin] = level;
    }
  }
  return { flux, bass };
}

export type Attack = { at: number; strength: number; bass: number };

// Local threshold over 300 ms, with a 55 ms refractory period. Keep the
// attack's sample-domain time, not the elapsed time of the analysis.
export function attacks(channels: Float32Array[]): Attack[] {
  const { flux, bass } = novelty(channels);
  const sum = new Float64Array(flux.length + 1);
  for (let i = 0; i < flux.length; i++) sum[i + 1] = sum[i] + flux[i];
  const peaks: Attack[] = [];
  for (let i = 0; i < flux.length; i++) {
    if (flux[i] <= (flux[i - 1] ?? 0) || flux[i] < (flux[i + 1] ?? 0)) continue;
    const lo = Math.max(0, i - 30),
      hi = Math.min(flux.length, i + 31);
    const mean = (sum[hi] - sum[lo]) / (hi - lo);
    const strength = flux[i] - 1.5 * mean;
    if (strength < 0.25) continue;
    const last = peaks.at(-1);
    // A flux peak marks the leading edge of the analysis window. Refine
    // against the waveform so sharp kicks don't land in the preceding beat.
    const at = attackTime(channels, i * hop);
    if (last && at - last.at < 55) {
      if (strength <= last.strength) continue;
      peaks.pop();
    }
    peaks.push({ at, strength, bass: bass[i] });
  }
  return peaks;
}

function attackTime(channels: Float32Array[], center: number) {
  let best = center,
    peak = 0;
  const end = Math.min(channels[0].length, center + size / 2);
  const block = sampleRate / 1000;
  let previous = 0;
  for (let i = Math.max(0, center - 2 * hop); i + block <= end; i += block) {
    let energy = 0;
    for (const channel of channels)
      for (let j = i; j < i + block; j++) energy += channel[j] ** 2;
    const rise = Math.sqrt(energy) - previous;
    if (rise > peak) {
      best = i;
      peak = rise;
    }
    previous = Math.sqrt(energy);
  }
  return Math.round((1000 * best) / sampleRate);
}
