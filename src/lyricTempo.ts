import { pulses, type Grid, type Meter } from "./barGrid.ts";
import { fitTempoMap, type Tick } from "./tempoMap.ts";

// Fit phrase rhythm first. Supplied word onsets can distinguish candidates,
// but neither projected syllables nor word density can introduce a section.
function middle(values: number[]) {
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[ordered.length >> 1];
}

// Require a repeated opening pattern. A pickup or second voice need not
// be part of it. Don't bridge an instrumental intro using guessed counts.
export function opening(starts: number[]) {
  if (starts.length < 8 || starts.length > 5000) return;
  for (let i = 0; i < Math.min(4, starts.length - 4); i++) {
    const gaps = starts.slice(i + 1, i + 5).map((at, j) => at - starts[i + j]);
    const ms = middle(gaps);
    if (ms < 650 || ms > 6800) continue;
    if (
      gaps.filter((gap) => Math.abs(gap / ms - 1) < 0.075).length >= 3 &&
      Math.abs(gaps[0] / ms - 1) < 0.075
    )
      return { i, ms };
  }
}

function triplet(starts: number[], i: number, prev: number, ms: number) {
  for (let n = 1; n <= 3; n++) {
    const actual = starts[i + n - 1];
    if (
      actual === undefined ||
      Math.abs(actual - prev - (ms * n) / 3) > ms * 0.06
    )
      return false;
  }
  return true;
}

// Count missing phrases as rests and half-lines as subdivisions. If a
// whole passage switches to double time it still lands on the old grid.
function phraseTicks(starts: number[], interval: number, stride: number) {
  const ticks: Tick[] = [{ at: starts[0], pulse: 0 }];
  const recent = [interval, interval];
  for (let i = 1; i < starts.length; i++) {
    const prev = ticks[ticks.length - 1];
    const ms = middle(recent);
    // Three equally spaced entrances can share one phrase. Ignoring just
    // the first would count the second as a new, faster downbeat.
    if (triplet(starts, i, prev.at, ms)) i += 2;
    const at = starts[i];
    const gap = at - prev.at;
    const relative = gap / ms;
    if (relative < 0.4) continue;
    // A wide change is not necessarily a rest. Only skip a whole phrase
    // when the gap is close to an integer multiple of the previous rate.
    const nearest = relative < 0.75 ? 0.5 : Math.round(relative);
    const multiple = Math.abs(relative / nearest - 1) <= 0.1 ? nearest : 1;
    if (multiple > 8 || !Number.isInteger(stride * multiple)) return;
    const pulse = prev.pulse + multiple * stride;
    ticks.push({ at, pulse });
    recent.push(gap / multiple);
    if (recent.length > 3) recent.shift();
  }
  return ticks;
}

function agreement(times: number[], start: number, bpm: number, division = 1) {
  let aligned = 0;
  for (const t of times) {
    const phase = ((t - start) * bpm * division) / 60000;
    if (Math.abs(phase - Math.round(phase)) < 0.14) aligned++;
  }
  return aligned / times.length;
}

function strideFor(interval: number, meter: Meter, bpm?: number) {
  const count = pulses[meter];
  if (bpm) {
    const ratio = (interval * bpm) / 60000;
    return [count / 2, count, 2 * count, 4 * count].find(
      (n) => Number.isInteger(n) && Math.abs(ratio / n - 1) < 0.05,
    );
  }
  const beat = interval / count;
  if (beat > 900) return count * 2;
  if (beat < 325 && count % 2 === 0) return count / 2;
  return count;
}

// A late entrance can move a least-squares slope without changing any
// subsequent interval. Require the typical gap itself to change as well.
function sustained(ticks: Tick[], map: Grid) {
  let first = 0,
    previous = 0;
  for (const mark of [...map.anchors, undefined]) {
    const gaps: number[] = [];
    while (
      first + 1 < ticks.length &&
      (!mark || ticks[first].at < mark.at - 110)
    ) {
      const a = ticks[first++],
        b = ticks[first];
      gaps.push((b.at - a.at) / (b.pulse - a.pulse));
    }
    if (gaps.length < 3) return false;
    const ms = middle(gaps);
    if (previous && Math.abs(ms / previous - 1) < 0.01) return false;
    previous = ms;
  }
  return true;
}

// Individual entrances are noisy. Compare the fitted phrase duration on
// both counts, not each line's distance from a narrow subdivision window.
// A five-beat line or seven eighths can describe the old pulse just as well.
function oldGrouping(
  phrases: number[],
  previous: number,
  bpm: number,
  division: number,
) {
  const gaps: number[] = [];
  for (let i = 1; i < phrases.length; i++) {
    const beats = Math.round(((phrases[i] - phrases[i - 1]) * bpm) / 60000);
    if (beats > 0) gaps.push(beats);
  }
  if (!gaps.length) return true;
  const old = (middle(gaps) * previous) / bpm;
  const fits = (n: number) =>
    Math.abs(old * n - Math.round(old * n)) <= 0.01 * old * n;
  return fits(division) || (bpm > previous && fits(3));
}

function supportsChange(
  phrases: number[],
  words: number[],
  at: number,
  previous: number,
  bpm: number,
  meter: Meter,
) {
  const division = meter === "6/8" ? 3 : 2;
  if (words.length >= 8) {
    const old = Math.max(
      agreement(words, at, previous, division),
      bpm > previous ? agreement(words, at, previous, 3) : 0,
    );
    const support = agreement(words, at, bpm, division) - old;
    if (Math.abs(support) > 0.12) return support > 0;
  }
  return !oldGrouping(phrases, previous, bpm, division);
}

// Move forward once per source. A word timestamp identical to the line
// timestamp isn't an independent vote for a tempo change.
function passages(times: number[]) {
  let i = 0;
  return (start: number, end: number) => {
    while (times[i] < start) i++;
    const first = i;
    while (times[i] < end) i++;
    return times.slice(first, i);
  };
}

// Compare each passage to the last supported pulse, not to the tempo of
// the whole track. A flow change in one verse must not erase a later cut.
function confirmedSections(
  starts: number[],
  words: number[],
  grid: Grid,
  openingBpm: number,
) {
  const entrances = new Set(starts);
  const lines = passages(starts);
  const onsets = passages([...new Set(words)].filter((t) => !entrances.has(t)));
  const anchors: Grid["anchors"] = [];
  const known = [openingBpm];
  for (const [i, mark] of grid.anchors.entries()) {
    const end = grid.anchors[i + 1]?.at ?? Infinity;
    const last = anchors.at(-1);
    const previous = last?.bpm ?? openingBpm;
    const bpm = mark.bpm!;
    if (Math.abs(bpm / previous - 1) < 0.01) continue;
    // A return to a confirmed tempo has support outside this passage.
    if (
      !known.some((rate) => Math.abs(bpm / rate - 1) < 0.01) &&
      !supportsChange(
        lines(mark.at - 110, end - 110),
        onsets(mark.at, end),
        mark.at,
        previous,
        bpm,
        grid.meter,
      )
    )
      continue;
    const elapsed = mark.at - (last?.at ?? grid.start);
    const bars = (elapsed * previous) / (60000 * pulses[grid.meter]);
    // Recount any merged phrases at the accepted rate. If the proposed
    // cut would be off the downbeat, the count is still ambiguous.
    if (Math.abs(bars - Math.round(bars)) > 0.1) continue;
    known.push(bpm);
    anchors.push({ ...mark, bar: (last?.bar ?? 1) + Math.round(bars) });
  }
  return anchors;
}

export function lyricTempoMap(
  starts: number[],
  words: number[],
  duration: number,
  interval: number,
  meter: Meter,
  tagged?: number,
): Grid | undefined {
  const stride = strideFor(interval, meter, tagged);
  if (!stride) return;
  const ticks = phraseTicks(starts, interval, stride);
  if (!ticks) return;
  const map = fitTempoMap(ticks, meter, duration, 55);
  if (!map || (tagged && Math.abs(map.bpm / tagged - 1) > 0.01)) return;
  const bpm = tagged ?? Math.round(map.bpm * 100) / 100;
  const steady: Grid = { meter, start: map.start, bpm, anchors: [] };
  if (!map.anchors.length) {
    // If the verse doubles its line count, the shorter lines can outvote
    // the original bar length in a global histogram.
    const changed = ticks.filter(
      (t, i) => i && t.pulse - ticks[i - 1].pulse !== stride,
    );
    const regrouped = starts.length - ticks.length + changed.length;
    return regrouped >= 3 &&
      agreement(
        ticks.map((t) => t.at),
        steady.start,
        bpm,
      ) >= 0.9
      ? steady
      : undefined;
  }
  if (!sustained(ticks, map)) return;
  const anchors = confirmedSections(starts, words, map, bpm);
  return anchors.length ? { ...steady, anchors, cueResolution: "ms" } : steady;
}
