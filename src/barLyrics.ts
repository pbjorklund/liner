import { isAlias, parseAllDocuments, visit } from "yaml";
import {
  alignWordTiming,
  cues,
  wordSegments as words,
  type TimedWords,
  type Segment,
  type CueLine,
} from "./timing.ts";
import { syllables } from "./syllables.ts";
import type { Dictionary } from "./barRhymes.ts";
export { hitsFor, type Hit } from "./vocalTimeline.ts";
export type BarLine = CueLine & { until?: number; hint?: Segment };

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export const boundaries = (text: string) =>
  new Set(Array.from(graphemes.segment(text), (s) => s.index));
function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function millis(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}
type FileLine = {
  start_ms: number;
  end_ms?: number;
  text: string;
  words?: unknown[];
};
function timed(v: unknown): v is FileLine {
  return (
    object(v) &&
    typeof v.text === "string" &&
    millis(v.start_ms) &&
    (v.end_ms == null || (millis(v.end_ms) && v.end_ms >= v.start_ms))
  );
}
function parseFile(file: string) {
  if (file.length > 500000 || new TextEncoder().encode(file).length > 500000)
    return;
  const documents = parseAllDocuments(file, {
    schema: "core",
    strict: true,
    uniqueKeys: true,
    logLevel: "silent",
  });
  if (documents.length !== 1) return;
  const doc = documents[0];
  if (doc.errors.length || doc.warnings.length) return;
  let count = 0;
  visit(doc, (_, node, path) => {
    if (
      ++count > 50000 ||
      path.length > 12 ||
      isAlias(node) ||
      (object(node) && (node.tag || node.anchor))
    )
      throw Error("Unsupported lyric structure");
  });
  const value: unknown = doc.toJS({ maxAliasCount: 0 });
  if (
    !object(value) ||
    value.version !== "1.0" ||
    !object(value.metadata) ||
    !Array.isArray(value.lines)
  )
    return;
  const { offset_ms, instrumental } = value.metadata;
  if (instrumental || (offset_ms != null && offset_ms !== 0)) return;
  return value.lines as unknown[];
}
// LRC offsets move the entire transcription, not only line cues. Align the
// provider in the same time domain before applying the listener's offset.
function shift(line: TimedWords, offset: number) {
  if (!offset) return line;
  line.at -= offset;
  if (line.until !== undefined) line.until -= offset;
  for (const s of line.segments) {
    s.at -= offset;
    if (s.end !== undefined) s.end -= offset;
  }
  return line;
}
function fineLines(duration: number, offset: number, file?: string) {
  const lines: TimedWords[] = [];
  if (!file) return lines;
  try {
    for (const raw of parseFile(file) ?? []) {
      if (!timed(raw)) continue;
      const line = fineLine(raw, duration ? duration + offset : 0);
      if (line) lines.push(shift(line, offset));
    }
  } catch {
    return [];
  }
  return lines;
}
function fineLine(line: FileLine, duration: number): TimedWords | undefined {
  const text = line.text.trim(),
    at = line.start_ms;
  if (!text || (duration && at >= duration + 1000)) return;
  const until = line.end_ms ?? undefined;
  if (line.words == null || (Array.isArray(line.words) && !line.words.length)) {
    if (until === undefined) return;
    const segments = /^\S+$/u.test(text) ? [{ from: 0, at, end: until }] : [];
    return { text, at, until, segments };
  }
  const parts = validSegments(text, fileWords(line.text, line.words), duration);
  if (
    !parts.length ||
    parts[0].at < at ||
    parts[0].at - at > 600 ||
    (until !== undefined && parts.at(-1)!.at > until)
  )
    return;
  return { text, at, until, segments: plausible(parts, text) };
}
// A burst of several whole words a few milliseconds apart is a collapsed
// alignment, not rapid syllabic delivery. Keep its onset and the next
// usable anchor. This check never applies to inline or listener marks.
function plausible(parts: Segment[], text: string) {
  const starts = new Set(
    Array.from(words.segment(text))
      .filter((s) => s.isWordLike)
      .map((s) => s.index),
  );
  let last = 0;
  return parts.filter((p, i) => {
    if (
      i &&
      p.end === undefined &&
      starts.has(p.from) &&
      p.at - parts[last].at < 40 * (i - last)
    )
      return false;
    last = i;
    return true;
  });
}
function fileWords(text: string, parts?: unknown[]) {
  if (!Array.isArray(parts)) return [];
  let offset = 0;
  const result: Segment[] = [];
  const head = text.length - text.trimStart().length;
  for (const part of parts) {
    if (!timed(part) || !part.text) return [];
    // Some word arrays include separators, others leave spaces in the line.
    if (!text.startsWith(part.text, offset))
      offset += text.slice(offset).match(/^\s+/u)?.[0].length ?? 0;
    if (!text.startsWith(part.text, offset)) return [];
    // Opening quotes and parentheses belong to the word, not to an
    // additional syllable. Keep offsets in the original UTF-16 string.
    const first = part.text.search(/[\p{L}\p{N}]/u);
    if (first >= 0)
      result.push({
        at: part.start_ms,
        end: part.end_ms ?? undefined,
        from: result.length ? offset - head + first : 0,
      });
    offset += part.text.length;
  }
  return text.slice(offset).trim() ? [] : result;
}
function leading(t: string, head: boolean) {
  const padding = t.match(/^\s+/u)?.[0].length ?? 0;
  if (head) return padding;
  return (
    padding +
    (t.slice(padding).match(/^[\p{Ps}\p{Pi}"']+(?=[\p{L}\p{N}])/u)?.[0]
      .length ?? 0)
  );
}
// Player durations can be rounded to seconds. Retain the source tail
// within that final second, then clip after applying the listener offset.
function validSegments(text: string, parts: Segment[], duration: number) {
  if (!parts.length) return [];
  const starts = boundaries(text);
  let last = -Infinity;
  const result: Segment[] = [];
  for (const p of parts) {
    if (
      !starts.has(p.from) ||
      p.at < last ||
      (duration > 0 && p.at >= duration + 1000)
    )
      return [];
    const from = p.from + leading(text.slice(p.from), p.from === 0);
    if (!starts.has(from) || from <= (result.at(-1)?.from ?? -1)) return [];
    result.push({ ...p, from });
    last = p.at;
  }
  return result;
}

export type Change = {
  at?: number;
  end?: number;
  split?: boolean;
  join?: boolean;
  family?: string;
  pronunciation?: string;
  ending?: boolean;
};
export type Changes = Record<string, Change>;
export type Unit = {
  id: string;
  voice: number;
  line: number;
  from: number;
  text: string;
  word: string;
  at?: number;
  end?: number;
  stress?: number;
  ending: boolean;
  part: boolean;
  changed: Change;
};
export type Phrase = { line: number; units: Unit[] };

// Inline times belong to the displayed text. Only fill the gaps between
// them, preserving a final closing LRC tag even when more words fit inside.
function fits(s: Segment, prev?: Segment, next?: Segment, end?: number) {
  return (
    s.from !== next?.from &&
    s.at > (prev?.at ?? -Infinity) &&
    s.at < (next?.at ?? end ?? Infinity)
  );
}
function withEnds(inline: Segment[], fine: Segment[]) {
  const byStart = new Map(fine.map((s) => [s.from, s]));
  return inline.map((s) => {
    const other = byStart.get(s.from);
    if (other?.at !== s.at || s.end !== undefined || other.end === undefined)
      return s;
    return { ...s, end: other.end, wordOnly: other.wordOnly };
  });
}
function combine(inline: Segment[], fine: Segment[]) {
  if (!inline.length) return fine;
  if (!fine.length) return inline;
  const merged: Segment[] = [];
  let i = 0;
  const end = inline.at(-1)?.end;
  inline = withEnds(inline, fine);
  for (const s of fine) {
    while (i < inline.length && inline[i].from < s.from)
      merged.push(inline[i++]);
    const next = inline[i];
    if (!fits(s, merged.at(-1), next, end)) continue;
    merged.push(s);
  }
  merged.push(...inline.slice(i));
  if (end !== undefined && merged.at(-1) !== inline.at(-1)) {
    const tail = merged.indexOf(inline.at(-1)!);
    merged[tail] = { ...merged[tail], end: undefined };
    merged[merged.length - 1] = { ...merged.at(-1)!, end };
  }
  return merged;
}

// Allow an overlapping voice, but don't borrow word starts from a later
// verse or play them over a marked break. Explicit LRC holds are separate.
function windows(voices: CueLine[]) {
  const starts = [
    ...new Set(voices.flatMap((c) => (c.at === undefined ? [] : [c.at]))),
  ];
  const breaks = new Map<number, number>();
  for (const c of voices) {
    if (c.at === undefined) continue;
    if (nonVocal(c)) breaks.set(c.at, c.at);
    // Blank LRC cues can be truncated to centiseconds. A precise word
    // start in the same bin still belongs to the preceding line.
    else if (!c.text) breaks.set(c.at, c.at + 10);
  }
  const limits = new Map<number, { stop: number; rest: number }>();
  let rest = Infinity;
  for (let i = starts.length - 1; i >= 0; i--) {
    const next = starts[i + 1];
    if (next !== undefined && breaks.get(next) === next) rest = next;
    limits.set(starts[i], {
      stop: breaks.get(next) ?? starts[i + 2] ?? Infinity,
      rest,
    });
  }
  return limits;
}
function nonVocal(c: CueLine) {
  return /^(?:[♪♫♬🎵🎶\s]+|\[instrumental(?: break)?\]|\(instrumental(?: break)?\))$/iu.test(
    c.text,
  );
}
function providerSegments(
  c: CueLine,
  parts: Segment[],
  duration: number,
  stop: number,
  rest: number,
) {
  const valid = validSegments(c.text, parts, duration);
  const kept = valid.filter((s) => s.at < stop);
  for (const s of kept) if (s.end !== undefined) s.end = Math.min(rest, s.end);
  // When a later timestamp is excluded, the preceding end still belongs
  // to its own word. It must not move to a newly estimated neighbor.
  if (kept.length && kept.length < valid.length) kept.at(-1)!.wordOnly = true;
  return kept;
}
// IDs refer to source occurrences, never to inferred beat positions or colors.
export function lyricLines(
  source: string,
  file: string | undefined,
  duration: number,
): BarLine[] {
  const { voices, offset } = cues(source);
  const files = alignWordTiming(voices, fineLines(duration, offset, file));
  const limits = files.size ? windows(voices) : undefined;
  return voices.map((c) => {
    if (nonVocal(c)) return { ...c, text: "", segments: [] };
    const match = files.get(c);
    // Clip playback, not local stamps. A negative listener offset can
    // bring the last word back inside the recording.
    const inline = validSegments(c.text, c.segments, 0);
    if (!match) return { ...c, until: c.close, segments: inline };
    const { stop: boundary, rest } = limits!.get(c.at!)!;
    const stop = Math.min(boundary, c.close ?? Infinity);
    const fine = providerSegments(c, match.segments, duration, stop, rest);
    const hint = match.hint && match.hint.at < stop ? match.hint : undefined;
    const until =
      match.until === undefined ? undefined : Math.min(match.until, rest);
    return {
      ...c,
      until: c.close ?? until,
      hint,
      segments: combine(inline, fine),
    };
  });
}
type Start = { part: boolean; stress?: number };
function explicitStarts(c: CueLine, voice: number, edits: Changes) {
  const supplied = new Set(c.segments.map((s) => s.from));
  for (const { index } of graphemes.segment(c.text)) {
    const edit = edits[voice + ":" + index];
    if (edit?.split || edit?.at !== undefined) supplied.add(index);
  }
  return supplied;
}
function startsFor(
  c: CueLine,
  voice: number,
  edits: Changes,
  dict?: Dictionary,
) {
  const starts = new Map<number, Start>([[0, { part: false }]]);
  const supplied = explicitStarts(c, voice, edits);
  let first = true;
  for (const { index, segment, isWordLike } of words.segment(c.text)) {
    if (!isWordLike) continue;
    const at = first ? 0 : index;
    first = false;
    starts.set(at, { part: false });
    if (!dict) continue;
    const chosen = edits[voice + ":" + at]?.pronunciation;
    const parts = syllables(segment, dict, chosen);
    alignCuts(parts, supplied, index, segment.length);
    for (const { start, stress } of parts) {
      starts.set(start ? index + start : at, { part: !!start, stress });
    }
  }
  for (const from of supplied)
    if (!starts.has(from)) starts.set(from, { part: true });
  for (const from of starts.keys())
    if (from && edits[voice + ":" + from]?.join) starts.delete(from);
  return [...starts.entries()].sort(([a], [b]) => a - b);
}
// A supplied cut replaces the nearest proposed cut in the same word.
// A single inline stamp must not suppress all other syllables of that word.
function alignCuts(
  parts: ReturnType<typeof syllables>,
  supplied: Set<number>,
  index: number,
  length: number,
) {
  const free = parts
    .slice(1)
    .filter((part) => !supplied.has(index + part.start));
  if (!free.length) return;
  for (let offset = 1; offset < length && free.length; offset++) {
    if (!supplied.has(index + offset) || parts.some((p) => p.start === offset))
      continue;
    const nearest = free.reduce((a, b) =>
      Math.abs(a.start - offset) <= Math.abs(b.start - offset) ? a : b,
    );
    nearest.start = offset;
    free.splice(free.indexOf(nearest), 1);
  }
}

// Opening punctuation travels with its word, while edit keys and source
// timestamps keep pointing to the same letter as before.
function displayStarts(text: string, starts: ReturnType<typeof startsFor>) {
  return starts.map(([from], i) => {
    if (!i) return from;
    const prefix = text
      .slice(starts[i - 1][0], from)
      .match(/\s([\p{Ps}\p{Pi}"']+)$/u);
    return from - (prefix?.[1].length ?? 0);
  });
}
// Joining removes an onset, not the closing timestamp of the joined
// span. Consume every source cut covered by the new unit. Only the last
// syllable of a span can sustain to its release.
function releases(
  c: CueLine,
  starts: ReturnType<typeof startsFor>,
  times: Map<number, Segment>,
) {
  let cursor = 0,
    span: Segment | undefined;
  return starts.map((_, i) => {
    const next = starts[i + 1]?.[0];
    while (
      cursor < c.segments.length &&
      c.segments[cursor].from < (next ?? Infinity)
    )
      span = c.segments[cursor++];
    if (next === undefined) return c.close ?? span?.end;
    if (!times.has(next) && !(span?.wordOnly && !starts[i + 1][1].part)) return;
    const end = span?.end;
    span = undefined;
    return end;
  });
}
function lineUnits(
  c: CueLine,
  voice: number,
  edits: Changes,
  dict?: Dictionary,
): Unit[] {
  const times = new Map(c.segments.map((s) => [s.from, s]));
  const starts = startsFor(c, voice, edits, dict);
  const display = displayStarts(c.text, starts);
  const ends = releases(c, starts, times);
  return starts.map(([from, { part, stress }], i) => {
    const id = voice + ":" + from,
      changed = edits[id] ?? {};
    const text = c.text.slice(display[i], display[i + 1]);
    const stamp = times.get(from);
    return {
      id,
      voice,
      line: c.line,
      from: display[i],
      part,
      stress,
      text,
      word: text.trim(),
      at: changed.at ?? stamp?.at,
      end: changed.end ?? (changed.at === undefined ? ends[i] : undefined),
      changed,
      ending: changed.ending ?? i === starts.length - 1,
    };
  });
}
export function phrases(
  lines: CueLine[],
  edits: Changes,
  dict: Dictionary | null = {},
): Phrase[] {
  return lines.map((c, voice) => ({
    line: c.line,
    units: c.text.trim() ? lineUnits(c, voice, edits, dict ?? undefined) : [],
  }));
}
