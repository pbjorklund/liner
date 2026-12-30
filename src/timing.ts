import { groupsOf } from "./lrc.ts";

export type Line = { at?: number; text: string };
export type Note = {
  id: number;
  fragment: string;
  body: string;
  author: string | null;
  votes?: number | null;
  state?: string | null;
  verified?: boolean;
  url: string;
};
export type Song = { id: number; title: string; artist: string; url: string };
export type Track = {
  title: string;
  artist: string;
  id: string;
  album: string;
  duration: number;
  position: number;
  playing: boolean;
  speed?: number;
  bpm?: number;
  positionKnown?: boolean;
  art?: string;
  albumArtist?: string;
  date?: string;
  /** Name of the player publishing this track, when known. */
  player?: string;
  /** Transient identity for rechecking the native seek target, not a storage key. */
  seekKey?: string;
  /** What the player calls itself in the desktop media controls. */
  source?: string;
};
export type Segment = {
  from: number;
  at: number;
  end?: number;
  wordOnly?: boolean;
};
export type CueLine = Line & {
  segments: Segment[];
  line: number;
  close?: number;
};
// Keep simultaneous voices distinct for Bars, and map each to the same
// canonical reader row used by notes, pins and layout changes.
export function cues(source: string, fine = true) {
  const { groups, intro, offset } = groupsOf(source, fine);
  const lines: Line[] = [],
    voices: CueLine[] = [];
  function add(c: CueLine) {
    const prev = lines.at(-1);
    if (c.at !== undefined && prev?.at === c.at) {
      if (!c.text || prev.text === c.text) return;
      prev.text = [prev.text, c.text].filter(Boolean).join("\n");
    } else
      lines.push(
        c.at === undefined ? { text: c.text } : { at: c.at, text: c.text },
      );
    c.line = lines.length - 1;
    voices.push(c);
  }
  if (groups.length) {
    intro.forEach(add);
    for (const { cue, after } of groups.sort((a, b) => a.at - b.at)) {
      add(cue);
      after.forEach(add);
    }
  } else if (source)
    for (const text of source.split(/\r\n?|\n/))
      add({ text, line: 0, segments: [] });
  return { lines, voices, offset, timed: groups.length > 0 };
}
export function parseLrc(source: string): Line[] {
  const { lines, timed } = cues(source, false);
  return timed ? lines : [];
}
export function currentLine(lines: Line[], position?: number) {
  return position === undefined
    ? -1
    : lines.findLastIndex((l) => l.at !== undefined && l.at <= position);
}

export const normalize = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}|['’]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
// Some catalogs append a studio label to every track. A bare word, a
// subtitle or a different take (including Live in Studio) is part of the title.
export function withoutStudio(title: string) {
  const base = title
    .trim()
    .replace(
      /(?:\(\s*studio(?:\s+version)?\s*\)|\[\s*studio(?:\s+version)?\s*\]|\s[-\u2013\u2014]\s+studio(?:\s+version)?)$/i,
      "",
    )
    .trimEnd();
  return normalize(base) ? base : title;
}

// SONE can list the same guest in the artist credits and the title.
function withoutGuest(title: string) {
  return (
    title
      .replace(/\s*[(\[](?:feat\.?|ft\.?|featuring)\s+[^)\]]+[)\]]\s*$/i, "")
      .trim() || title
  );
}
// Guest credits can appear on either side of the studio label.
export function songTitle(title: string) {
  const credited = withoutGuest(title);
  const base = withoutStudio(credited);
  return base === credited ? base : withoutGuest(base);
}
export function autoMatch(track: Track, hits: Song[]) {
  const artist = normalize(track.artist.split(", ")[0]);
  const title = normalize(track.title);
  if (!artist || !title) return;
  const candidates = hits.filter((hit) => normalize(hit.artist) === artist);
  const exact = candidates.filter((hit) => normalize(hit.title) === title);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const base = normalize(songTitle(track.title));
  const matches = candidates.filter(
    (hit) => normalize(songTitle(hit.title)) === base,
  );
  return matches.length === 1 ? matches[0] : undefined;
}
// The displayed LRC owns all character offsets (including saved edits). A
// Lyricsfile is a second transcription, not a replacement for that text.
export type TimedWords = Line & {
  at: number;
  segments: Segment[];
  until?: number;
};
export const wordSegments = new Intl.Segmenter(undefined, {
  granularity: "word",
});
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const tokenKey = (s: string) =>
  s.normalize("NFC").toLowerCase().replace(/['’]/gu, "");
function tokens(text: string) {
  const terms: { key: string; from: number; raw: string }[] = [];
  for (const s of wordSegments.segment(text)) {
    if (!s.isWordLike) continue;
    terms.push({
      key: tokenKey(s.segment),
      raw: s.segment,
      from: s.index,
    });
  }
  return terms;
}
type Tokens = ReturnType<typeof tokens>;

// A normalized prefix length is not a character offset. Map it back to
// the original spelling, and never split a combining sequence.
function compoundCut(word: Tokens[number], prefix: string) {
  let length = 0;
  for (const { segment, index } of graphemes.segment(word.raw)) {
    length += tokenKey(segment).length;
    if (length === prefix.length) return word.from + index + segment.length;
    if (length > prefix.length) return;
  }
}
// A compound written as one provider word supplies only one start.
function commonPrefix(a: Tokens, b: Tokens) {
  const matched = new Map<number, number>();
  let i = 0,
    j = 0;
  while (i < a.length && j < b.length) {
    const left = a[i].key,
      right = b[j].key;
    if (left === right) matched.set(i++, b[j++].from);
    else if (b[j + 1] && left === right + b[j + 1].key) {
      matched.set(i++, b[j].from);
      j += 2;
    } else if (a[i + 1] && right === left + a[i + 1].key) {
      const word = b[j++];
      matched.set(i++, word.from);
      const cut = compoundCut(word, left);
      if (cut !== undefined) matched.set(i, cut);
      i++;
    } else break;
  }
  return { matched, i, j };
}
function matchingTerms(a: Tokens, b: Tokens) {
  const { matched, i, j } = commonPrefix(a, b);
  if (i === a.length && j === b.length) return { matched, complete: true };
  return changedTerms(a, b, matched, i, j);
}
function changedTerms(
  a: Tokens,
  b: Tokens,
  matched: Map<number, number>,
  i: number,
  j: number,
) {
  // Keep the common edges of a revision. If prefix and suffix overlap,
  // either occurrence of a repeated word could have supplied its stamp.
  let x = a.length,
    y = b.length;
  while (x && y && a[x - 1].key === b[y - 1].key) {
    x--;
    y--;
    if (x >= i && y >= j) matched.set(x, b[y].from);
  }
  removeOverlap(matched, i, x, b[y]?.from ?? Infinity);
  const keys = new Set(Array.from(matched.keys(), (n) => a[n].key));
  if (repeatedTail(a, b, i, matched.size)) return { matched, complete: false };
  if (
    keys.size < 2 ||
    matched.size < 3 ||
    Math.max(x - i, y - j) > matched.size / 2
  )
    return;
  return { matched, complete: false };
}
// An extra copy at the end doesn't invalidate the distinct opening run.
function repeatedTail(a: Tokens, b: Tokens, i: number, size: number) {
  return (
    i >= 3 &&
    i === b.length &&
    a.length === i + 1 &&
    a[i].key === a[i - 1].key &&
    size === i - 1 &&
    new Set(b.map((t) => t.key)).size > 1
  );
}
function removeOverlap(
  matched: Map<number, number>,
  prefix: number,
  from: number,
  targetStart: number,
) {
  for (const [n, target] of matched) {
    if (n < prefix && (n >= from || target >= targetStart)) matched.delete(n);
  }
}
function mappedStart(
  from: number,
  source: number,
  target: number | undefined,
  line: string,
  text: string,
) {
  if (target === undefined) return;
  if (from <= source) return target;
  // Transfer internal cuts only when the original character prefix still
  // agrees. validSegments checks grapheme boundaries after remapping.
  const end = target + from - source;
  if (
    line.slice(source, from).toLowerCase() ===
    text.slice(target, end).toLowerCase()
  )
    return end;
}
function remap(line: TimedWords, cue: CueLine) {
  if (line.text === cue.text)
    return { segments: line.segments, complete: true };
  const a = tokens(line.text),
    b = tokens(cue.text);
  if (!a.length || !b.length) return;
  const match = matchingTerms(a, b);
  if (!match) return;
  const segments: Segment[] = [];
  let i = 0;
  for (const s of line.segments) {
    while (i + 1 < a.length && a[i + 1].from <= s.from) i++;
    const start = mappedStart(
      s.from,
      a[i].from,
      match.matched.get(i),
      line.text,
      cue.text,
    );
    if (start === undefined) continue;
    const from = start === b[0].from ? 0 : start;
    if (from && !segments.length && s.at <= cue.at!) continue;
    // A changed neighbor has no stamp of its own to close this span.
    segments.push({ ...s, from, wordOnly: !match.complete });
  }
  if (!segments.length && line.segments.length) return;
  return { segments, complete: match.complete };
}

// A single substituted word still occupies a known slot. Its time is a
// projection hint only: it is not a stamp for the displayed transcription.
function slotHint(cue: CueLine, file: TimedWords, parts: Segment[]) {
  const source = file.segments;
  if (source.length < 4 || parts.length !== source.length - 1) return;
  const a = tokens(file.text),
    b = tokens(cue.text);
  if (a.length !== source.length || a.length !== b.length) return;
  let slot = -1;
  for (let i = 0; i < a.length; i++) {
    if (i && source[i].from !== a[i].from) return;
    if (a[i].key === b[i].key) continue;
    if (slot !== -1) return;
    slot = i;
  }
  if (slot > 0) return { from: b[slot].from, at: source[slot].at };
}
type Pair = {
  hint?: Segment;
  cue: CueLine;
  file: TimedWords;
  rank: number;
  segments: Segment[];
  until?: number;
};
function propose(cue: CueLine, file: TimedWords): Pair | undefined {
  const match = remap(file, cue);
  if (!match) return;
  const exact = cue.at === file.at || cue.at === Math.floor(file.at / 10) * 10;
  return {
    cue,
    file,
    rank: match.complete ? (exact ? 3 : 2) : 1,
    hint: match.complete ? undefined : slotHint(cue, file, match.segments),
    segments: match.segments,
    until: match.complete ? file.until : undefined,
  };
}
// Demand a unique best match in BOTH directions. In particular don't
// choose the closest of two plausible repetitions just because it is closer.
type Choice = { rank: number; pair?: Pair };
function prefer<T>(choices: Map<T, Choice>, key: T, pair: Pair) {
  const old = choices.get(key);
  if (!old || pair.rank > old.rank) choices.set(key, { rank: pair.rank, pair });
  else if (pair.rank === old.rank) old.pair = undefined;
}
function ordered(
  forward: Map<CueLine, Choice>,
  reverse: Map<TimedWords, Choice>,
) {
  const result = new Map<CueLine, Pair>();
  let previous: Pair | undefined;
  for (const { pair } of forward.values()) {
    if (!pair || reverse.get(pair.file)?.pair !== pair) continue;
    if (
      previous &&
      previous.cue.at !== pair.cue.at &&
      previous.file.at > pair.file.at
    ) {
      result.delete(previous.cue);
      continue;
    }
    result.set(pair.cue, pair);
    previous = pair;
  }
  return result;
}
// The provider can wrap a phrase differently. Split only at an actual
// word onset near the second cue, with exact agreement across both rows.
// The two pieces still have to win the normal one-to-one assignment.
function splitAt(file: TimedWords, first: CueLine, next: CueLine) {
  const left = tokens(first.text),
    right = tokens(next.text);
  if (!left.length || !right.length) return;
  const all = tokens(file.text);
  if (
    all.length !== left.length + right.length ||
    ![...left, ...right].every((t, i) => t.key === all[i].key)
  )
    return;
  const from = all[left.length].from;
  const k = file.segments.findIndex((s) => s.from === from);
  if (k <= 0 || Math.abs(file.segments[k].at - next.at!) > 600) return;
  const segments = file.segments
    .slice(k)
    .map((s) => ({ ...s, from: s.from - from }));
  return [
    {
      at: file.at,
      text: file.text.slice(0, from).trimEnd(),
      segments: file.segments.slice(0, k),
    },
    {
      at: segments[0].at,
      text: file.text.slice(from),
      segments,
      until: file.until,
    },
  ];
}
function rewrap(voices: CueLine[], files: TimedWords[]) {
  const candidates = voices.filter((c) => c.at !== undefined);
  const positions = new Map(voices.map((cue, i) => [cue, i]));
  let first = 0;
  return files.flatMap((file) => {
    while (first < candidates.length && candidates[first].at! < file.at - 600)
      first++;
    const a = candidates[first],
      b = candidates[first + 1];
    if (
      !b ||
      a.at! > file.at + 600 ||
      b.at! <= file.at + 600 ||
      (file.segments.at(-1)?.at ?? 0) < b.at! - 600
    )
      return file;
    if (positions.get(b) !== positions.get(a)! + 1) return file;
    return splitAt(file, a, b) ?? file;
  });
}
export function alignWordTiming(voices: CueLine[], input: TimedWords[]) {
  const files = rewrap(
    voices,
    input.sort((a, b) => a.at - b.at),
  );
  const forward = new Map<CueLine, Choice>(),
    reverse = new Map<TimedWords, Choice>();
  files.sort((a, b) => a.at - b.at);
  let first = 0;
  for (const cue of voices) {
    if (!cue.text || cue.at === undefined) continue;
    while (first < files.length && files[first].at < cue.at - 600) first++;
    // Bound candidate work on malformed piles of simultaneous cues.
    if (files[first + 24] && files[first + 24].at <= cue.at + 600) continue;
    for (let i = first; i < files.length && files[i].at <= cue.at + 600; i++) {
      const pair = propose(cue, files[i]);
      if (!pair) continue;
      prefer(forward, cue, pair);
      prefer(reverse, files[i], pair);
    }
  }
  return ordered(forward, reverse);
}

export type Passage = { note: Note; start: number; end: number; lane: number };
// Separate occurrences share a footnote number but occupy distinct grid spans.
export function passages(rows: Note[][]) {
  const result: Passage[] = [];
  const last = new Map<number, Passage>();
  rows.forEach((row, i) => {
    for (const note of row) {
      const prev = last.get(note.id);
      if (prev && prev.end === i - 1) {
        prev.end = i;
        continue;
      }
      const span = { note, start: i, end: i, lane: 0 };
      last.set(note.id, span);
      result.push(span);
    }
  });
  const laneEnds: number[] = [];
  for (const span of result) {
    const free = laneEnds.findIndex((end) => end < span.start);
    span.lane = free === -1 ? laneEnds.length : free;
    laneEnds[span.lane] = span.end;
  }
  return result;
}
// Only the standalone reader (no lyrics loaded) can show unanchored notes.
// Derive the list and its footnote numbers from the same matches in every view.
export function reading(source: string, notes: Note[]) {
  const { lines, timed } = cues(source, false);
  const unique = [...new Map(notes.map((n) => [n.id, n])).values()];
  const aligned = align(lines, unique);
  const ordered = source ? [...new Set(aligned.flat())] : unique;
  const numbers = new Map(ordered.map((n, i) => [n.id, i + 1]));
  return { lines, aligned, ordered, numbers, timed };
}
export type Reading = ReturnType<typeof reading>;

// Match complete token spans across line boundaries, including repeated choruses.
export function align(lines: Line[], notes: Note[]) {
  const result = lines.map(() => new Set<Note>());
  let stream = " ";
  const owner: number[] = [];
  lines.forEach(({ text }, i) => {
    const s = normalize(text);
    if (!s) return;
    const start = stream.length;
    stream += s + " ";
    owner.length = stream.length;
    owner.fill(i, start);
  });
  for (const note of notes) {
    const s = normalize(note.fragment);
    if (!s) continue;
    for (
      let at = stream.indexOf(" " + s + " ");
      at >= 0;
      at = stream.indexOf(" " + s + " ", at + 1)
    ) {
      for (let i = owner[at + 1]; i <= owner[at + s.length]; i++)
        if (lines[i].text) result[i].add(note);
    }
  }
  return result.map((set) => [...set]);
}
