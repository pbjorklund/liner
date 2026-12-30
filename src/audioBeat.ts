import { type Attack, attacks, sampleRate } from "./audioOnsets.ts";
import { measures, pulses, type Grid } from "./barGrid.ts";
import { fitTempoMap, type Tick } from "./tempoMap.ts";

// A tempogram is a sequence of local period distributions. Keep competing
// pulse interpretations until the complete recording has been considered.
const minPeriod = 250,
  maxPeriod = 1200,
  resolution = 5;
const bins = (maxPeriod - minPeriod) / resolution + 1;
const hop = 1000,
  radius = 4000;
const period = (bin: number) => minPeriod + bin * resolution;
const octave = (a: number, b: number) => Math.log2(a / b);

// Vote for a pulse using pairs of attacks up to eight pulses apart. A
// longer observation spans the same attack jitter over more beats.
function vote(hist: Float64Array, gap: number, weight: number, count: number) {
  const end = Math.min(8, Math.floor(gap / minPeriod));
  for (let n = Math.max(1, Math.ceil(gap / maxPeriod)); n <= end; n++) {
    const ms = gap / n;
    const spread = 0.012 * ms + 22 / n;
    const bin = (ms - minPeriod) / resolution;
    const lo = Math.max(0, Math.floor(bin - (2 * spread) / resolution));
    const hi = Math.min(bins - 1, Math.ceil(bin + (2 * spread) / resolution));
    // A repeat one bar later supports every pulse in the pattern. Without
    // that meter preference a syncopated kick can suggest three beats over four.
    const amplitude =
      weight * (n === count ? count : n === 2 ? 1.5 : 1 / Math.sqrt(n));
    for (let k = lo; k <= hi; k++) {
      const x = (period(k) - ms) / spread;
      hist[k] += amplitude * Math.exp(-0.5 * x * x);
    }
  }
}

function windowScores(
  events: Attack[],
  left: number,
  center: number,
  prior: number,
  count: number,
) {
  const hist = new Float64Array(bins);
  for (let i = left; i < events.length && events[i].at < center + radius; i++) {
    const a = events[i];
    for (let j = i + 1; j < events.length; j++) {
      const b = events[j],
        gap = b.at - a.at;
      if (gap > radius || b.at >= center + radius) break;
      const taper = 1 - Math.abs(center - (a.at + b.at) / 2) / radius;
      vote(hist, gap, (a.strength * b.strength) ** 1.4 * taper, count);
    }
  }
  const peak = Math.max(...hist);
  if (!peak) return hist;
  for (let i = 0; i < bins; i++) {
    // Use the reader's count as a preference, not a fixed tempo. An
    // ambiguous loop can support both normal and double time.
    const distance = octave(period(i), prior);
    // Short periods collect more multiples in a fixed window.
    hist[i] =
      Math.log(0.06 + hist[i] / peak) +
      0.35 * Math.log(period(i) / 500) -
      0.52 * distance ** 2;
  }
  return hist;
}

function tempoPath(events: Attack[], duration: number, guide: Grid) {
  // A gradual rubato and a cut to a new beat are different transitions.
  // Penalize either a small rate deviation or a discrete section change.
  const penalty = Array.from({ length: bins }, (_, i) =>
    Float64Array.from({ length: bins }, (_, j) => {
      const d = octave(period(i), period(j));
      return Math.min(80 * d * d, 1.2 + 0.8 * d * d);
    }),
  );
  let previous = new Float64Array(bins);
  const history: Uint16Array[] = [];
  let left = 0;
  for (let center = 0; center < duration; center += hop) {
    while (left < events.length && events[left].at < center - radius) left++;
    const score = windowScores(
      events,
      left,
      center,
      60000 / guide.bpm,
      pulses[guide.meter],
    );
    const from = new Uint16Array(bins);
    for (let i = 0; i < bins; i++) {
      let best = -Infinity;
      for (let j = 0; j < bins; j++) {
        const candidate = previous[j] - penalty[i][j];
        if (candidate > best) {
          best = candidate;
          from[i] = j;
        }
      }
      score[i] += best;
    }
    previous = score;
    history.push(from);
  }
  let bin = previous.indexOf(Math.max(...previous));
  const path = new Float64Array(history.length);
  for (let i = history.length - 1; i >= 0; i--) {
    path[i] = period(bin);
    bin = history[i][bin];
  }
  return (at: number) => path[Math.min(path.length - 1, Math.round(at / hop))];
}

// A gap can contain a silent downbeat at a tempo change. For each pair
// of local periods, fit an integer number of pulses on each side of the
// cut. The mixed duration is linear in the number before the cut.
function spacingError(
  gap: number,
  count: number,
  span: number,
  periods: number[],
) {
  let error = Math.abs(octave(gap, count * span));
  if (count === 1) return error;
  for (const other of periods) {
    if (other === span) continue;
    const split = Math.round((gap - count * other) / (span - other));
    const first = Math.max(1, Math.min(count - 1, split));
    const expected = first * span + (count - first) * other;
    error = Math.min(error, Math.abs(octave(gap, expected)));
  }
  return error;
}

// Track phase on actual attacks, allowing missing beats. The tempo path
// constrains plausible spacing, not the exact position of any downbeat.
function beatPath(events: Attack[], local: (at: number) => number) {
  const score = new Float64Array(events.length);
  const from = new Int32Array(events.length).fill(-1);
  const steps = new Uint16Array(events.length);
  // Windows overlap a cut. Let the attacks choose its exact beat by
  // considering both neighbouring periods near a change, not their mean.
  const periods = events.map(({ at }) => [
    ...new Set([
      local(at),
      local(Math.max(0, at - 2 * hop)),
      local(at + 2 * hop),
    ]),
  ]);
  let last = 0;
  for (let i = 0; i < events.length; i++) {
    const current = events[i];
    for (let j = i - 1; j >= 0; j--) {
      const gap = current.at - events[j].at;
      if (gap > 16 * maxPeriod) break;
      if (gap < minPeriod * 0.85) continue;
      for (let k = 0; k < periods[j].length; k++) {
        const span = periods[j][k];
        const count = Math.max(1, Math.round(gap / span));
        // Penalize phase error in beats, not relative error in gap length.
        // Missing attacks shouldn't make a quarter-beat slip any cheaper.
        const drift = count * spacingError(gap, count, span, periods[j]);
        const candidate =
          score[j] -
          40 * drift * drift -
          0.18 * (count - 1) -
          (k === 0 ? 0 : 0.2);
        if (candidate > score[i]) {
          score[i] = candidate;
          from[i] = j;
          steps[i] = count;
        }
      }
    }
    // Compress accents so a few loud offbeats can't outweigh a longer
    // run of quieter, consistently spaced attacks.
    score[i] += Math.sqrt(current.strength);
    if (score[i] > score[last]) last = i;
  }
  const path = [];
  for (let i = last; i >= 0; i = from[i])
    path.push({ ...events[i], steps: steps[i] });
  let pulse = 0;
  return path
    .reverse()
    .map((event) => ({ ...event, pulse: (pulse += event.steps) }));
}

type Beat = Attack & Tick;
export type AudioMap = {
  grid: Grid;
  hits: number;
  total: number;
  medianError: number;
};

// Measure coverage from the complete attack set, not just the hits the
// path selected. Each beat gets at most one vote, even in a dense roll.
const hitWindow = 45;
function nearestAttack(events: Attack[]) {
  let i = 0;
  return (time: number) => {
    while (
      i + 1 < events.length &&
      Math.abs(events[i + 1].at - time) < Math.abs(events[i].at - time)
    )
      i++;
    return Math.abs(events[i].at - time);
  };
}
function evaluate(events: Attack[], grid: Grid, duration: number) {
  const distance = nearestAttack(events);
  const errors: number[] = [];
  let hits = 0,
    gap = 0,
    mark = 0;
  let atCut = false;
  for (const row of measures(grid, duration, 0)) {
    if (row.number === grid.anchors[mark]?.bar) {
      atCut = true;
      mark++;
    }
    for (const time of row.beats.slice(0, -1)) {
      if (time < 0 || time >= duration) continue;
      const error = distance(time);
      errors.push(error);
      if (error > hitWindow) gap++;
      // A cut inside a missing bar can be counted from either side.
      if (atCut && gap >= pulses[grid.meter]) return;
      if (error <= hitWindow) {
        gap = 0;
        hits++;
        atCut = false;
      }
    }
  }
  errors.sort((a, b) => a - b);
  return {
    grid,
    hits,
    total: errors.length,
    medianError: Math.round(errors[errors.length >> 1]),
  };
}

function choosePhase(
  events: Attack[],
  beats: Beat[],
  guide: Grid,
  duration: number,
) {
  const count = pulses[guide.meter];
  let result: AudioMap | undefined,
    best = -Infinity;
  for (let phase = 0; phase < count; phase++) {
    const accents = beats.filter((b) => b.pulse % count === phase);
    if (accents.length < 3) continue;
    const first = accents[0].pulse;
    const points = beats
      .filter((b) => b.pulse >= first)
      .map(({ at, pulse }) => ({ at, pulse: pulse - first }));
    const grid = fitTempoMap(points, guide.meter, duration, 24);
    if (!grid) continue;
    const map = evaluate(events, grid, duration);
    if (!map) continue;
    const accent =
      accents.reduce((sum, b) => sum + b.strength + b.bass, 0) / accents.length;
    const bar = (count * 60000) / grid.bpm;
    const alignment = Math.cos(
      (2 * Math.PI * (grid.start - guide.start)) / bar,
    );
    const score =
      accent +
      0.25 * alignment +
      (2 * map.hits) / map.total -
      map.medianError / hitWindow;
    if (score > best) {
      result = map;
      best = score;
    }
  }
  return result;
}

// The path above has already selected onsets near its predicted beats.
// Check *all* attacks independently for a recurring pulse or subdivision
// in every section. Random, densely spaced peaks can fool the path alone.
function periodic(events: Attack[], grid: Grid, duration: number) {
  const starts = [{ bar: 1, at: grid.start, bpm: grid.bpm }, ...grid.anchors];
  let index = 0;
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i],
      next = starts[i + 1],
      end = next?.at ?? duration;
    const ms = next
      ? (end - start.at) / ((next.bar - start.bar) * pulses[grid.meter])
      : 60000 / start.bpm!;
    const sums = [0, 0, 0, 0];
    let power = 0;
    while (index < events.length && events[index].at < end) {
      const { at, strength } = events[index++];
      const angle = (2 * Math.PI * (at - start.at)) / ms;
      power += strength ** 2;
      for (let j = 0; j < sums.length; j++)
        sums[j] += strength * Math.cos((j + 1) * angle);
    }
    // Under random phases each sum has variance half the weight power.
    if (!power || Math.max(...sums) < 4 * Math.sqrt(power / 2)) return false;
  }
  return true;
}

export function detectBeats(channels: Float32Array[], guide: Grid) {
  const duration = (1000 * channels[0].length) / sampleRate;
  const raw = attacks(channels);
  if (raw.length < 12) return;
  // Normalize against strong transients, not a single loud opening hit.
  const scale = raw.map((p) => p.strength).sort((a, b) => a - b)[
    Math.floor(raw.length * 0.9)
  ];
  const events = raw
    .filter((p) => p.strength > 0.1 * scale)
    .map((p) => ({
      at: p.at,
      strength: Math.min(1.5, (p.strength + 0.35 * p.bass) / scale),
      bass: Math.min(1, p.bass / scale),
    }));
  if (events.length < 12) return;
  const beats = beatPath(events, tempoPath(events, duration, guide));
  if (beats.length < 12 || beats.at(-1)!.at - beats[0].at < duration * 0.6)
    return;
  const map = choosePhase(events, beats, guide, duration);
  if (
    map &&
    map.medianError <= 30 &&
    map.hits >= map.total * 0.6 &&
    periodic(events, map.grid, duration)
  )
    return map;
}
