import type { BarLine, Phrase, Unit } from "./barLyrics.ts";

// Learn only from actual onsets in this recording. Keep projected times
// out of Unit.at: neither another prediction nor the editor may treat an
// inferred repeat as another observation.
type Example = Unit[];
type Interval = {
  left: number;
  right: number;
  start: number;
  stop?: number;
  word?: boolean;
};
type Pulse = (at: number) => number;

function shape(units: Unit[]) {
  return JSON.stringify(
    units.map((u) => [
      u.part,
      u.word
        .normalize("NFC")
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, ""),
    ]),
  );
}
function examples(phrases: Phrase[]) {
  const groups = new Map<string, Example[]>();
  for (const { units } of phrases) {
    if (units.length < 2 || !units.some((u) => u.at !== undefined)) continue;
    const key = shape(units),
      group = groups.get(key) ?? [];
    // Bound the work on a refrain repeated hundreds of times.
    if (group.length < 32) group.push(units);
    groups.set(key, group);
  }
  return groups;
}

// Transfer the relative rhythm between two anchors, not the other
// performance's absolute times. With no right anchor use elapsed beats.
function transfer(donor: Example, gap: Interval, beat: Pulse) {
  const { left, right, start, stop } = gap;
  const a = donor[left].at,
    b = donor[right]?.at;
  if (a === undefined) return;
  let scale = beat(start) / beat(a);
  if (stop !== undefined) {
    if (b === undefined || b <= a) return;
    const stretch = (stop - start) / (b - a);
    if (stretch < scale * 0.65 || stretch > scale * 1.5) return;
    scale = stretch;
  }
  return { example: donor, origin: a, scale };
}
function consensus(values: number[], tolerance: number, required: number) {
  if (values.length < required) return;
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  const center = (values[mid] + values[(values.length - 1) >> 1]) / 2;
  const near = values.filter((t) => Math.abs(center - t) <= tolerance);
  if (near.length * 3 >= values.length * 2) return center;
}
// Check the entire prediction, including the space for any syllables
// that have no matching observations. Don't collapse them into one frame.
function usable(start: number, stop: number, units = 1) {
  return stop - start >= 40 * units;
}
function estimate(values: number[], pulse: number, gap: Interval) {
  const typical =
    values.reduce((sum, t) => sum + t - gap.start, 0) / values.length;
  const tolerance = Math.max(Math.min(90, pulse * 0.16), 0.1 * typical);
  return consensus(
    values,
    tolerance,
    gap.word || gap.stop === undefined ? 2 : 1,
  );
}
function inferGap(
  units: Unit[],
  donors: Example[],
  gap: Interval,
  beat: Pulse,
  limit: number,
  projected: Map<Unit, number>,
) {
  const { left, right, start, stop } = gap;
  for (let i = left; i < right; i++) if (units[i].end !== undefined) return;
  const samples = donors
    .map((d) => transfer(d, gap, beat))
    .filter((s) => s !== undefined);
  const times = new Map<number, number>();
  let previous = start,
    index = left;
  for (let i = left + 1; i < right; i++) {
    const values: number[] = [];
    for (const { example, origin, scale } of samples) {
      const at = example[i].at;
      if (at !== undefined) values.push(start + (at - origin) * scale);
    }
    if (!values.length) continue;
    const at = estimate(values, beat(start), gap);
    if (at === undefined) return;
    if (!usable(previous, at, i - index)) return;
    times.set(i, at);
    index = i;
    previous = at;
  }
  if (!usable(previous, stop ?? limit, right - index)) return;
  times.forEach((at, i) => projected.set(units[i], at));
}
function inferPhrase(
  units: Unit[],
  line: BarLine,
  donors: Example[],
  beat: Pulse,
  limit: number,
  projected: Map<Unit, number>,
) {
  let left = 0;
  for (let right = 1; right <= units.length; right++) {
    const stop = units[right]?.at;
    if (stop === undefined && right < units.length) continue;
    const start = units[left].at ?? (left === 0 ? line.at : undefined);
    if (start !== undefined && right > left + 1) {
      inferGap(
        units,
        donors,
        { left, right, start, stop },
        beat,
        limit,
        projected,
      );
    }
    left = right;
  }
}
// The same word can have the same internal rhythm in different lines.
// Compare like syllable cuts, with two independently timed examples and
// a nearby following onset to bound the word on both sides.
function wordRuns(phrases: Phrase[], beat: Pulse) {
  const groups = new Map<string, Example[]>();
  for (const { units } of phrases) {
    let left = 0;
    for (let i = 1; i < units.length; i++) {
      if (units[i].part) continue;
      const a = units[left].at,
        b = units[i].at;
      if (
        i - left > 1 &&
        a !== undefined &&
        b !== undefined &&
        b > a &&
        b - a <= beat(a) * 2
      ) {
        const key = shape(units.slice(left, i));
        const group = groups.get(key) ?? [];
        group.push(units.slice(left, i + 1));
        groups.set(key, group);
      }
      left = i;
    }
  }
  return groups.values();
}
function inferWords(
  phrases: Phrase[],
  beat: Pulse,
  projected: Map<Unit, number>,
) {
  for (const runs of wordRuns(phrases, beat)) {
    const donors = runs
      .filter((r) => r.every((u) => u.at !== undefined))
      .slice(0, 32);
    if (donors.length < 2) continue;
    for (const units of runs) {
      const right = units.length - 1;
      if (
        units
          .slice(1, right)
          .some((u) => u.at !== undefined || projected.has(u))
      )
        continue;
      const start = units[0].at!,
        stop = units[right].at!;
      inferGap(
        units,
        donors,
        { left: 0, right, start, stop, word: true },
        beat,
        stop,
        projected,
      );
    }
  }
}
function applyHint(
  units: Unit[],
  line: BarLine,
  limit: number,
  projected: Map<Unit, number>,
) {
  const hint = line.hint;
  if (!hint) return;
  const i = units.findIndex((u) => u.id === u.voice + ":" + hint.from);
  if (i < 1 || units[i].at !== undefined) return;
  const before = units
    .slice(0, i)
    .findLast((u) => u.at !== undefined || u.end !== undefined);
  const after = units.slice(i + 1).find((u) => u.at !== undefined);
  const start = before?.end ?? before?.at ?? line.at;
  if (
    start !== undefined &&
    usable(start, hint.at) &&
    usable(hint.at, after?.at ?? limit)
  )
    projected.set(units[i], hint.at);
}
export function inferOnsets(
  lines: BarLine[],
  phrases: Phrase[],
  limits: (number | undefined)[],
  beat: Pulse,
) {
  const groups = examples(phrases),
    projected = new Map<Unit, number>();
  for (const [i, { units }] of phrases.entries()) {
    if (!units.length || units.every((u) => u.at !== undefined)) continue;
    const line = lines[i],
      limit = line.until ?? limits[i] ?? Infinity;
    const donors = groups.get(shape(units));
    if (donors && !line.hint)
      inferPhrase(units, line, donors, beat, limit, projected);
    applyHint(units, line, limit, projected);
  }
  inferWords(phrases, beat, projected);
  return projected;
}
