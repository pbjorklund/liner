import { measures, pulses, type Grid, type Meter } from "./barGrid.ts";

// A tick is an observed position in the recording, never a projected syllable.
// Pulse numbers need not be consecutive (rests, missing cues).
export type Tick = { pulse: number; at: number };

type Sums = {
  n: number;
  x: number;
  y: number;
  xx: number;
  xy: number;
  yy: number;
};
function moments(points: Tick[]) {
  const sums: Sums[] = [{ n: 0, x: 0, y: 0, xx: 0, xy: 0, yy: 0 }];
  for (const { pulse: x, at: y } of points) {
    const p = sums[sums.length - 1];
    sums.push({
      n: p.n + 1,
      x: p.x + x,
      y: p.y + y,
      xx: p.xx + x * x,
      xy: p.xy + x * y,
      yy: p.yy + y * y,
    });
  }
  return sums;
}

// Least-squares timing error in constant time. Forcing a line through
// noisy end cues would reward extra sections even on a steady beat.
function cost(sums: Sums[], i: number, j: number) {
  const a = sums[i],
    b = sums[j + 1];
  const n = b.n - a.n,
    x = b.x - a.x,
    y = b.y - a.y;
  const xx = b.xx - a.xx - (x * x) / n;
  const xy = b.xy - a.xy - (x * y) / n;
  const yy = b.yy - a.yy - (y * y) / n;
  return Math.max(0, yy - (xy * xy) / xx);
}

// The backing beat can change on a silent downbeat. When a gap straddles
// just one possible boundary, allow it as a knot. Its interpolated time is
// only an initial guess: never include it as evidence in either fit.
function boundaries(points: Tick[], count: number) {
  const edges = [{ tick: points[0], left: 0, right: 0 }];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const pulse = (Math.floor(a.pulse / count) + 1) * count;
    if (pulse < b.pulse && pulse + count > b.pulse) {
      const at = a.at + (pulse - a.pulse) * period(a, b);
      edges.push({ tick: { pulse, at }, left: i - 1, right: i });
    }
    if (b.pulse % count === 0 || i === points.length - 1)
      edges.push({ tick: b, left: i, right: i });
  }
  return edges;
}

// Penalized segmented regression. Boundaries are shared by both sections,
// so a change of slope cannot cause a time jump or duplicate a downbeat.
function partition(points: Tick[], count: number, noise: number) {
  const sums = moments(points);
  const edges = boundaries(points, count);
  const scores = new Float64Array(edges.length).fill(Infinity);
  const previous = new Uint32Array(edges.length);
  scores[0] = 0;
  // Each added section fits both a change position and a new slope.
  const penalty = 4 * Math.log(points.length) * noise ** 2;
  for (let j = 1; j < edges.length; j++) {
    const end = edges[j];
    for (let i = 0; i < j; i++) {
      const start = edges[i];
      if (
        end.tick.pulse - start.tick.pulse < count * 3 ||
        end.left - start.right < 3
      )
        continue;
      const score = scores[i] + cost(sums, start.right, end.left) + penalty;
      if (score < scores[j]) {
        scores[j] = score;
        previous[j] = i;
      }
    }
  }
  const knots = [edges.at(-1)!.tick];
  let i = edges.length - 1;
  while (i > 0) {
    i = previous[i];
    knots.push(edges[i].tick);
  }
  return knots.reverse();
}

// With the change positions fixed, solve for ALL knot times together, not
// just the potentially early/late onset sitting exactly on each boundary.
// A sample involves only two adjacent knots, giving a tridiagonal system.
function refit(points: Tick[], knots: Tick[], noise: number) {
  const n = knots.length;
  const diagonal = new Float64Array(n),
    rhs = new Float64Array(n),
    side = new Float64Array(n);
  let i = 0;
  for (const { pulse, at } of points) {
    while (pulse > knots[i + 1].pulse) i++;
    const a = knots[i],
      b = knots[i + 1];
    const right = (pulse - a.pulse) / (b.pulse - a.pulse),
      left = 1 - right;
    const error = Math.abs(at - left * a.at - right * b.at);
    // Huber weighting limits the influence of a late vocal entrance.
    const weight = error <= noise ? 1 : noise / error;
    diagonal[i] += weight * left * left;
    diagonal[i + 1] += weight * right * right;
    side[i] += weight * left * right;
    rhs[i] += weight * left * at;
    rhs[i + 1] += weight * right * at;
  }
  for (let j = 1; j < n; j++) {
    const ratio = side[j - 1] / diagonal[j - 1];
    diagonal[j] -= ratio * side[j - 1];
    rhs[j] -= ratio * rhs[j - 1];
  }
  for (let j = n - 1; j >= 0; j--) {
    const next = j + 1 < n ? side[j] * knots[j + 1].at : 0;
    knots[j].at = (rhs[j] - next) / diagonal[j];
  }
}

function period(a: Tick, b: Tick) {
  return (b.at - a.at) / (b.pulse - a.pulse);
}

function supported(points: Tick[], knots: Tick[], noise: number) {
  let start = 0;
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1],
      b = knots[i];
    const ms = period(a, b);
    if (!(ms >= 200 && ms <= 2000)) return false;
    let good = 0,
      end = start;
    while (end < points.length && points[end].pulse <= b.pulse) {
      const p = points[end++];
      if (Math.abs(p.at - a.at - (p.pulse - a.pulse) * ms) <= 2 * noise) good++;
    }
    if (good < (end - start) * 0.8) return false;
    start = points[end - 1].pulse === b.pulse ? end - 1 : end;
  }
  return true;
}

// A song may start with a pickup or a long instrumental. Extend the first
// fitted section backwards by whole measures, never by fractional beats.
function toGrid(knots: Tick[], meter: Meter): Grid {
  const count = pulses[meter];
  const ms = period(knots[0], knots[1]);
  const bar = ms * count;
  const intro = Math.max(0, Math.floor((knots[0].at + 0.5) / bar));
  const start = Math.max(0, Math.round(knots[0].at - intro * bar));
  const anchors = knots.slice(1, -1).map((mark, i) => ({
    bar: intro + 1 + mark.pulse / count,
    beat: 1,
    at: Math.round(mark.at),
    bpm: 60000 / period(mark, knots[i + 2]),
  }));
  return { meter, start, bpm: 60000 / ms, anchors };
}

// The partition compares independent lines. Once they share downbeats,
// an apparent switch can shrink below the uncertainty of a single cue.
// Compare the fitted bend to one straight line through its neighbours.
function continuousFit(points: Tick[], knots: Tick[], noise: number) {
  for (;;) {
    for (let pass = 0; pass < 3; pass++) refit(points, knots, noise);
    let weakest = noise,
      remove = -1;
    for (let i = 1; i < knots.length - 1; i++) {
      const a = knots[i - 1],
        b = knots[i],
        c = knots[i + 1];
      const bend = Math.abs(b.at - a.at - (b.pulse - a.pulse) * period(a, c));
      if (bend < weakest) {
        weakest = bend;
        remove = i;
      }
    }
    if (remove < 0) return;
    knots.splice(remove, 1);
  }
}

// Inputs begin on a proposed downbeat (pulse zero). Times are milliseconds.
export function fitTempoMap(
  points: Tick[],
  meter: Meter,
  duration: number,
  noise: number,
) {
  const count = pulses[meter];
  if (
    points.length < 4 ||
    points[0].pulse !== 0 ||
    points.at(-1)!.pulse < count * 3
  )
    return;
  // Keep the fit bounded for very long recordings; retain measure boundaries.
  const step = Math.ceil(points.at(-1)!.pulse / (count * 1024));
  const sample =
    step === 1
      ? points
      : points.filter(
          (p, i) => !(p.pulse % (step * count)) || i === points.length - 1,
        );
  if (sample.length < 4) return;
  const knots = partition(sample, count, noise).map((p) => ({ ...p }));
  continuousFit(points, knots, noise);
  if (!supported(points, knots, noise)) return;
  const grid = toGrid(knots, meter);
  try {
    measures(grid, duration, points.at(-1)!.at);
    return grid;
  } catch {
    // Untrusted cue ranges must not make an otherwise readable file fail.
    return;
  }
}
