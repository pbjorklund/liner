import { defaultGrid, pulses, type Grid, type Meter } from "./barGrid.ts";
import { normalize, type CueLine } from "./timing.ts";
import { lyricTempoMap, opening } from "./lyricTempo.ts";

export type Estimate = {
  grid: Grid;
  basis: "metadata" | "lyrics" | "fallback" | "sections";
};

const meters = Object.keys(pulses) as Meter[];
const distance = (n: number) => Math.abs(n - Math.round(n));
function median(values: number[]) {
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return (values[mid] + values[(values.length - 1) >> 1]) / 2;
}
function gaps(times: number[]) {
  return times.slice(1).map((at, i) => at - times[i]);
}

// A line may cover half a bar, a whole bar, or several bars. Prefer a
// recurring interval over an isolated pickup, echo or instrumental break.
const lengths = [1, 2, 4, 0.5, 1.5];
function support(intervals: number[], bar: number) {
  let total = 0,
    matches = 0;
  for (const n of intervals) {
    const ratio = n / bar;
    const bars = Math.round(ratio * 2) / 2;
    // A half-time candidate must not get twice the timing tolerance
    // for the very same onset pair.
    const error = Math.abs(ratio - bars) * (bars === 0.5 ? 2 : 1);
    if (error > 0.1 || !lengths.includes(bars)) continue;
    matches++;
    total += (1 - 5 * error) * (bars === 1 ? 1 : bars === 2 ? 0.8 : 0.6);
  }
  return matches >= 2 && matches >= intervals.length / 2 ? total : 0;
}
function period(starts: number[], linesOnly: boolean) {
  const intervals = gaps(starts).filter((n) => n >= 450 && n <= 12000);
  let best = 0,
    score = 0;
  for (const gap of intervals) {
    for (const count of lengths) {
      const bar = gap / count;
      if (bar < 950 || bar > 3400) continue;
      const total = support(intervals, bar);
      if (total > score) {
        best = bar;
        score = total;
      }
    }
  }
  if (!best) return;
  const period = median(
    intervals
      .map((n) => n / (Math.round((2 * n) / best) / 2))
      .filter((n) => Math.abs(n - best) < best * 0.1),
  );
  // With only line stamps, short repeated gaps often denote half-bars.
  return linesOnly && period < 1300 ? period * 2 : period;
}

// A single enhanced line can still contain a regular run of pulses.
function wordPulse(words: number[]) {
  const steps = gaps(words).filter((n) => n >= 90 && n <= 950);
  if (steps.length < 3) return;
  let step = median(steps);
  if (
    steps.filter((n) => Math.abs(n - step) < step * 0.12).length <
    steps.length * 0.65
  )
    return;
  while (step < 360) step *= 2;
  return step > 800 ? step / 2 : step;
}

// Estimate phase from the cluster of repeating line starts, not from a
// possible pickup. Refit the slope only when the tempo isn't supplied.
function fit(starts: number[], bar: number, fixed: boolean) {
  let origin = 0,
    best = 0;
  for (const start of starts) {
    const support = starts.reduce(
      (n, at) => n + Math.max(0, 1 - distance((at - start) / bar) * 6),
      0,
    );
    if (support > best) {
      best = support;
      origin = start;
    }
  }
  const aligned = starts.filter((at) => distance((at - origin) / bar) < 0.15);
  const indexes = aligned.map((at) => Math.round((at - origin) / bar));
  if (!fixed && aligned.length >= 3) {
    // A pickup can be close enough to be an inlier. Do not anchor the
    // slope to it: use the median across pairs of bar starts.
    const slopes: number[] = [];
    for (let i = 0; i < aligned.length; i++) {
      for (let j = i + 1; j < aligned.length; j++) {
        const count = indexes[j] - indexes[i];
        if (count >= 2) slopes.push((aligned[j] - aligned[i]) / count);
      }
    }
    if (slopes.length) bar = median(slopes);
  }
  const phase = aligned.length
    ? median(aligned.map((at, i) => at - indexes[i] * bar))
    : 0;
  const start = Math.round(phase - Math.floor(phase / bar) * bar);
  return { bar, start: start >= Math.round(bar) ? 0 : start };
}

// Local intervals identify the likely bar length, but an error of just a few
// ms per bar accumulates. Check the phase over the entire song before
// picking downbeat inliers. A repeated phrase can be consistently offbeat.
function repeats(lines: CueLine[], duration: number) {
  const groups = new Map<string, number[]>(),
    intervals: number[] = [];
  for (const { text, at } of lines) {
    if (at === undefined || at < 0 || (duration && at >= duration)) continue;
    const key = normalize(text);
    if (!key) continue;
    const times = groups.get(key) ?? [];
    times.push(at);
    groups.set(key, times);
  }
  // Pair each occurrence across the group. One badly timed entrance
  // must not bias every later repetition of the same words.
  for (const times of groups.values()) {
    const half = Math.ceil(times.length / 2);
    for (let i = half; i < times.length; i++) {
      const gap = times[i] - times[i - half];
      if (gap >= 12000) intervals.push(gap);
    }
  }
  return intervals.length >= 4 ? spread(intervals) : [];
}
function spread(points: number[]) {
  if (points.length <= 256) return points;
  return Array.from(
    { length: 256 },
    (_, i) => points[Math.round(((points.length - 1) * i) / 255)],
  );
}
function coherence(times: number[], repeats: number[], bar: number) {
  const scale = (2 * Math.PI) / bar;
  let x = 0,
    y = 0,
    x2 = 0,
    y2 = 0;
  for (const at of times) {
    const c = Math.cos(at * scale),
      s = Math.sin(at * scale);
    x += c;
    y += s;
    x2 += c * c - s * s;
    y2 += 2 * c * s;
  }
  // Starts half a bar apart cancel on the first harmonic.
  const phase =
    Math.max(Math.hypot(x, y), 0.8 * Math.hypot(x2, y2)) / times.length;
  if (!repeats.length) return phase;
  const agreement =
    repeats.reduce((sum, gap) => sum + Math.cos(gap * scale), 0) /
    repeats.length;
  const weight = Math.min(0.5, repeats.length / times.length);
  return phase * (1 - weight) + agreement * weight;
}
type Fit = ReturnType<typeof fit> & { score?: (bar: number) => number };
function globalFit(starts: number[], lags: () => number[], local: Fit): Fit {
  const span = starts.at(-1)! - starts[0];
  if (starts.length < 10 || span < 12 * local.bar) return local;
  const intervals = lags();
  const score = (bar: number) => coherence(starts, intervals, bar);
  let best = local.bar,
    top = score(best);
  // Search around the local meter, then refine only the winning peak.
  for (const [steps, width] of [
    [100, 0.05],
    [10, 0.0005],
    [10, 0.00005],
  ]) {
    const center = best;
    for (let i = -steps; i <= steps; i++) {
      const bar = center * (1 + (width * i) / steps);
      const value = score(bar);
      if (value > top) {
        top = value;
        best = bar;
      }
    }
  }
  if (top < 0.45) return local;
  return { ...fit(starts, best, true), score };
}

// Prefer a whole-number tempo only when the two fits are indistinguishable
// relative to the scatter and diverge by less than 1/20 bar over the song.
function regularize(base: Fit, points: number[], meter: Meter) {
  if (!base.score) return base;
  const minute = 60000 * pulses[meter];
  const rounded = minute / Math.round(minute / base.bar);
  const drift =
    (points.at(-1)! - points[0]) * Math.abs(1 / base.bar - 1 / rounded);
  const top = base.score(base.bar);
  if (drift > 0.05 || top - base.score(rounded) > (1 - top) * 0.025)
    return base;
  return fit(points, rounded, true);
}

// Line stamps often straddle the downbeat by a few milliseconds. Fit the
// grid to the leading edge of that cluster so a small timing variation
// doesn't push every other line into the previous bar. Keep real pickups.
function downbeat(starts: number[], phase: number, bar: number) {
  const tolerance = Math.min(90, bar * 0.05);
  let earliest = phase;
  for (const at of starts) {
    const offset = at - Math.round((at - phase) / bar) * bar;
    if (offset >= phase - tolerance) earliest = Math.min(earliest, offset);
  }
  return Math.max(0, Math.floor(earliest));
}

function meterScore(meter: Meter, bar: number, start: number, words: number[]) {
  const beat = bar / pulses[meter];
  const division = meter === "6/8" ? 3 : 2;
  // Prefer common time when the timestamps cannot distinguish meters.
  let score = meter === "4/4" ? 0.24 : 0;
  if (beat < 325 || beat > 900) score -= 0.4;
  if (words.length < 4) return score;
  let onBeat = 0,
    onDivision = 0;
  for (const at of words) {
    const pulse = (at - start) / beat;
    if (distance(pulse) < 0.08) onBeat++;
    if (distance(pulse * division) < 0.12) onDivision++;
  }
  // Six regular eighths can describe either triple or compound time.
  if (
    meter === "6/8" &&
    onDivision > words.length * 0.8 &&
    onBeat < words.length * 0.45
  )
    score += 0.25;
  return score + (onBeat + onDivision) / words.length;
}

function sample(lines: CueLine[], duration: number) {
  const valid = (at: number) => at >= 0 && (!duration || at < duration);
  const starts: number[] = [],
    words: number[] = [];
  for (const line of lines) {
    if (!line.text.trim()) continue;
    if (line.at !== undefined && valid(line.at) && line.at !== starts.at(-1))
      starts.push(line.at);
    for (const part of line.segments) {
      if (words.length >= 16384) break;
      if (valid(part.at)) words.push(part.at);
    }
  }
  return { starts, words: words.sort((a, b) => a - b) };
}

function chooseMeter(
  starts: number[],
  words: number[],
  length: number | undefined,
  step: number | undefined,
  signature: Meter | undefined,
  lags: () => number[],
) {
  const points = starts.length ? spread(starts) : words.slice(0, 1);
  const inferred =
    length && !step
      ? globalFit(points, lags, fit(points, length, false))
      : undefined;
  const candidates = (signature ? [signature] : meters).map((meter) => {
    const { bar, start } = inferred
      ? regularize(inferred, points, meter)
      : fit(points, step! * pulses[meter], true);
    let score = meterScore(meter, bar, start, words);
    if (step && length) {
      const ratio = length / bar;
      score -= Math.min(
        4 * Math.abs(Math.log(ratio)),
        0.4 + distance(ratio) * 4,
      );
    }
    return { meter, bar, start, score };
  });
  return candidates.sort((a, b) => b.score - a.score)[0];
}

// A second tempo can look like a different meter when measured against a
// single global BPM. Compare meters in the opening phrase pattern instead.
function sectionEstimate(
  starts: number[],
  words: number[],
  duration: number,
  signature?: Meter,
  bpm?: number,
): Estimate | undefined {
  const seed = opening(starts);
  if (!seed) return;
  const points = starts.slice(seed.i, seed.i + 5);
  const samples = words.filter((t) => t >= points[0] && t < points[4]);
  const meter =
    signature ??
    chooseMeter(
      points,
      spread(samples),
      seed.ms,
      bpm ? 60000 / bpm : undefined,
      undefined,
      () => [],
    ).meter;
  const grid = lyricTempoMap(
    starts.slice(seed.i),
    words,
    duration,
    seed.ms,
    meter,
    bpm,
  );
  if (grid)
    return {
      grid,
      basis: grid.anchors.length ? "sections" : bpm ? "metadata" : "lyrics",
    };
}

export function estimateGrid(
  lines: CueLine[],
  source: string,
  duration: number,
  playerBpm?: number,
): Estimate {
  const tagged = Number(
    source.match(/^[ \t]*\[bpm:[ \t]*(\d+(?:\.\d+)?)[ \t]*\][ \t]*$/im)?.[1],
  );
  const signature = source.match(
    /^[ \t]*\[(?:meter|time_signature):[ \t]*(4\/4|3\/4|6\/8)[ \t]*\][ \t]*$/im,
  )?.[1] as Meter | undefined;
  const bpm = [tagged, playerBpm].find(
    (n) => n !== undefined && n >= 30 && n <= 300,
  );
  const { starts, words } = sample(lines, duration);
  const sections = sectionEstimate(starts, words, duration, signature, bpm);
  if (sections) return sections;
  const length = period(
    starts.slice(0, 256),
    !bpm && !signature && words.length < 4,
  );
  const step = bpm ? 60000 / bpm : !length ? wordPulse(words) : undefined;
  if (!length && !step)
    return {
      grid: { ...defaultGrid, meter: signature ?? defaultGrid.meter },
      basis: "fallback",
    };
  const { meter, bar, start } = chooseMeter(
    starts,
    spread(words),
    length,
    step,
    signature,
    () => repeats(lines, duration),
  );
  const grid: Grid = {
    meter,
    bpm: bpm ?? Math.round((6000000 * pulses[meter]) / bar) / 100,
    start: duration && start >= duration ? 0 : downbeat(starts, start, bar),
    anchors: [],
  };
  return { grid, basis: bpm ? "metadata" : "lyrics" };
}
