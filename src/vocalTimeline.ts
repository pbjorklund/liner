import type { BarLine, Phrase, Unit } from "./barLyrics.ts";
import { inferOnsets } from "./vocalEvidence.ts";
import { defaultGrid, type Grid, measures, measureAt } from "./barGrid.ts";

// A projection only: no inferred millisecond ever becomes a source stamp,
// an edit, a seek target, or evidence for estimating the backing beat.
export type Hit = {
  line: number;
  at: number;
  end?: number;
  // Visual handoff inside a span whose end is supplied, not a new stamp.
  handoff?: number;
  // Brightness only: not evidence of a held note or a seek target.
  litUntil: number;
  units: Unit[];
  continues?: boolean;
  origin: "line" | "source" | "marked" | "estimated";
};

type Span = {
  start: number;
  origin: Hit["origin"];
  units: Unit[];
  until?: number;
  limit?: number;
};

// Equal line stamps denote concurrent voices. Both see the same next
// boundary, including an explicit instrumental marker with no words.
function limits(lines: BarLine[], phrases: Phrase[]) {
  const result: (number | undefined)[] = [];
  let current: number | undefined,
    next: number | undefined,
    earliest: number | undefined;
  for (let i = lines.length - 1; i >= 0; i--) {
    const at = lines[i].at;
    if (at !== undefined) {
      if (at !== current) {
        next = earliest;
        current = at;
        earliest = undefined;
      }
      const start = phrases[i].units[0]?.at ?? at;
      earliest = Math.min(earliest ?? Infinity, start);
    }
    result[i] = next;
  }
  return result;
}
function source(unit: Unit) {
  if (unit.changed.at !== undefined) return "marked";
  return unit.at !== undefined ? "source" : "line";
}
function tailBoundary(
  line: BarLine,
  tail: Span,
  next?: number,
  rest?: boolean,
) {
  // Two lines beginning almost together may be overlapping voices.
  // Don't squeeze a verse before an ad-lib, but respect a marked rest.
  if (line.until !== undefined) return line.until;
  if (next === undefined || next <= tail.start) return;
  if (
    rest ||
    tail.units.length === 1 ||
    next - tail.start >= tail.units.length * 75
  )
    return next;
}
function spans(
  line: BarLine,
  phrase: Phrase,
  projected: Map<Unit, number>,
  next?: number,
  rest?: boolean,
) {
  const parts: Span[] = [];
  for (const unit of phrase.units) {
    const last = parts.at(-1);
    const anchor =
      unit.at ?? projected.get(unit) ?? (unit.from === 0 ? line.at : undefined);
    if (anchor !== undefined) {
      if (last) last.limit = anchor;
      const origin = projected.has(unit) ? "estimated" : source(unit);
      parts.push({ start: anchor, origin, units: [unit], until: unit.end });
    } else if (last?.until !== undefined) {
      parts.push({
        start: last.until,
        origin: "estimated",
        units: [unit],
        until: unit.end,
      });
    } else if (last) {
      last.units.push(unit);
      last.until = unit.end;
    }
  }
  const tail = parts.at(-1);
  if (tail) tail.limit = tailBoundary(line, tail, next, rest);
  return parts;
}

function weight(unit: Unit) {
  const stress = unit.stress === 1 ? 1.18 : unit.stress === 0 ? 0.82 : 1;
  const pause = /[,;:.!?]$/u.test(unit.word) ? 0.35 : 0;
  return stress + pause;
}

// Learn from supplied gaps only. A span reaching the next line may
// contain silence, so prefer consecutive onsets within a voice. Normalize
// by the same stress weights used in projection, not by the word count.
function median(values: number[]) {
  values.sort((a, b) => a - b);
  return (values[values.length >> 1] + values[(values.length - 1) >> 1]) / 2;
}
function cadence(parts: Span[], beat: (at: number) => number) {
  const phrases = new Map<number, number[]>(),
    lines: number[] = [];
  for (const [i, p] of parts.entries()) {
    const end = p.until ?? p.limit;
    if (end === undefined || p.origin === "estimated") continue;
    const voice = p.units[0].voice;
    const next = parts[i + 1];
    const local = next?.units[0].voice === voice && next.origin !== "estimated";
    const perUnit = (end - p.start) / beat(p.start) / p.units.length;
    if (p.units.length >= 3 && perUnit >= 0.18 && perUnit <= 0.9)
      lines.push(perUnit);
    const weightSum = p.units.reduce((n, u) => n + weight(u), 0);
    const spacing = (end - p.start) / beat(p.start) / weightSum;
    if (spacing < 0.16 || spacing > 0.9) continue;
    if (local) {
      const samples = phrases.get(voice) ?? [];
      samples.push(spacing);
      phrases.set(voice, samples);
    }
  }
  return ratesFor(phrases, lines);
}
function ratesFor(phrases: Map<number, number[]>, lines: number[]) {
  // Don't spread the cadence of a fast verse to unrelated lines.
  const fallback = lines.length ? median(lines) : 0.5;
  const rates = new Map<number, number>();
  for (const [voice, samples] of phrases) {
    if (samples.length < 3) continue;
    const mid = median(samples);
    if (
      samples.filter((s) => Math.abs(s - mid) < mid * 0.2).length >=
      samples.length * 0.7
    )
      rates.set(voice, mid);
  }
  return (span: Span) => rates.get(span.units[0].voice) ?? fallback;
}

// Hand the light directly to the next nearby syllable. Beyond one pulse
// there may be a rest: give the last syllable one normal articulation,
// never a sustained tint. A real release or a marked end takes precedence.
function light(at: number, next: number, pulse: number, step: number) {
  const close = Math.min(pulse, 600);
  return next > at && next - at <= close
    ? next
    : at + Math.min(close, Math.max(150, step));
}
function project(
  p: Span,
  pulse: number,
  rate: number,
  offset: number,
  duration: number,
) {
  const step = rate * pulse;
  const weights = p.units.map(weight);
  const total = weights.reduce((sum, n) => sum + n, 0);
  const start = p.start + offset;
  // Respect exact ends. For an open span, bound the extrapolation so a
  // short phrase before a long instrumental doesn't fill the break.
  const expected = total * step;
  const room =
    p.limit !== undefined && p.limit > p.start ? p.limit - p.start : Infinity;
  const until =
    p.until !== undefined && p.until > p.start ? p.until : undefined;
  const stop =
    until !== undefined
      ? until + offset
      : start + (room <= expected * 1.45 ? room : expected);
  const limit = Math.min(duration || Infinity, stop);
  const interval = Math.max(0, limit - start) / total;
  let elapsed = 0;
  return p.units.map((unit, i): Hit => {
    const at = start + interval * elapsed;
    elapsed += weights[i];
    const next =
      i + 1 < p.units.length ? start + interval * elapsed : start + room;
    return {
      line: unit.line,
      units: [unit],
      at,
      origin: i === 0 ? p.origin : "estimated",
      litUntil: Math.min(duration || Infinity, light(at, next, pulse, step)),
      handoff:
        until !== undefined && i + 1 < p.units.length
          ? start + interval * elapsed
          : undefined,
      end:
        unit.end === undefined || unit.end + offset <= at
          ? undefined
          : Math.min(duration || Infinity, unit.end + offset),
    };
  });
}
export function release(hit: Hit) {
  return hit.end ?? hit.handoff ?? hit.litUntil;
}
function words(syllables: Hit[]) {
  const merged: Hit[] = [];
  for (const hit of syllables) {
    const unit = hit.units[0],
      last = merged.at(-1);
    if (unit.part && last && last.units[0].voice === unit.voice) {
      last.units.push(unit);
      // The final syllable owns the word's release, not its first cut.
      last.end = hit.end;
      last.handoff = hit.handoff;
      last.litUntil = hit.litUntil;
    } else merged.push(hit);
  }
  return merged;
}

function beatLength(
  grid: Grid,
  duration: number,
  through: number,
  offset: number,
) {
  const fallback = 60000 / grid.bpm;
  if (!grid.anchors.length) return () => fallback;
  let rows: ReturnType<typeof measures>;
  try {
    rows = measures(grid, duration, through);
  } catch {
    return () => fallback;
  } // The editor and canvas report invalid grids.
  return (time: number) => {
    const at = time + offset;
    const row = rows[measureAt(rows, at)];
    if (!row) return fallback;
    const i = row.beats.findLastIndex((t) => t <= at);
    return i < 0 ? fallback : row.beats[i + 1] - row.beats[i];
  };
}
export function hitsFor(
  lines: BarLine[],
  phrases: Phrase[],
  detail: boolean,
  offset: number,
  duration: number,
  grid: Grid = defaultGrid,
) {
  const ends = limits(lines, phrases);
  const rests = new Set(lines.filter((l) => !l.text).map((l) => l.at));
  const through = phrases.reduce(
    (max, p) =>
      p.units.reduce((n, u) => Math.max(n, (u.at ?? 0) + offset), max),
    lines.at(-1)?.at ?? 0,
  );
  const beat = beatLength(grid, duration, through, offset);
  const inferred = inferOnsets(lines, phrases, ends, beat);
  const parts = phrases.flatMap((phrase, i) =>
    spans(lines[i], phrase, inferred, ends[i], rests.has(ends[i])),
  );
  const rate = cadence(parts, beat);
  const projected = parts.flatMap((p) =>
    project(p, beat(p.start), rate(p), offset, duration),
  );
  const hits = (detail ? projected : words(projected)).filter(
    (h) => release(h) > 0 && (!duration || h.at < duration),
  );
  // Clip only the projected note. A sustained pickup may already be live
  // at zero; the editor and source must retain its true onset.
  for (const hit of hits) if (hit.at < 0) hit.at = 0;
  if (detail) markBreaks(hits);
  return hits.sort((a, b) => a.at - b.at);
}
function markBreaks(hits: Hit[]) {
  for (let i = 1; i < hits.length; i++) {
    const next = hits[i].units[0],
      prev = hits[i - 1].units[0];
    if (next.part && next.voice === prev.voice && !/[-‐‑\s]$/u.test(prev.text))
      hits[i - 1].continues = true;
  }
}
