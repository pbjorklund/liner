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
type Cue = { at: number; text: string; after: Line[] };
const metadata =
  /^\[(?:ar|al|ti|au|by|length|offset|re|ve|tool|id|la|encoding):[^\]]*\]$/i;
const stamp = /\[(\d{1,6}):([0-5]\d(?:[.,]\d+)?)\]/g;

function orderedLines(intro: Line[], cues: Cue[]) {
  const lines = [...intro];
  for (const { at, text, after } of cues.sort((a, b) => a.at - b.at)) {
    const prev = lines.at(-1);
    if (prev?.at === at) {
      if (text && text !== prev.text)
        prev.text = [prev.text, text].filter(Boolean).join("\n");
    } else lines.push({ at, text });
    for (const line of after) lines.push(line);
  }
  return lines;
}

// Keep unmarked text next to its cue without inventing timestamps or seek targets.
export function parseLrc(source: string): Line[] {
  const offset = Number(source.match(/\[offset:([+-]?\d{1,9})\]/i)?.[1] ?? 0);
  const intro: Line[] = [],
    cues: Cue[] = [];
  let after = intro;
  for (const raw of source.split(/\r\n?|\n/)) {
    const row = raw.trim();
    if (!row || metadata.test(row)) continue;
    const stamps = [...row.matchAll(stamp)];
    const text = row
      .replace(stamp, "")
      .replace(/<\d+:[0-5]\d(?:[.,]\d+)?>/g, "")
      .trim();
    if (!stamps.length) {
      if (text) after.push({ text });
      continue;
    }
    for (const [, min, sec] of stamps) {
      const at =
        Math.round((Number(min) * 60 + Number(sec.replace(",", "."))) * 1000) -
        offset;
      after = [];
      cues.push({ at, text, after });
    }
  }
  return cues.length ? orderedLines(intro, cues) : [];
}

export function currentLine(lines: Line[], position?: number) {
  if (position === undefined) return -1;
  return lines.findLastIndex(({ at }) => at !== undefined && at <= position);
}
export const normalize = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}|['’]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
// SONE can list the same guest in the artist credits and the title.
export function withoutGuest(title: string) {
  return (
    title
      .replace(/\s*[(\[](?:feat\.?|ft\.?|featuring)\s+[^)\]]+[)\]]\s*$/i, "")
      .trim() || title
  );
}
export function autoMatch(track: Track, hits: Song[]) {
  const matching = hits.filter(
    (hit) =>
      normalize(hit.title) === normalize(track.title) &&
      normalize(hit.artist) === normalize(track.artist.split(", ")[0]),
  );
  if (matching.length) return matching.length === 1 ? matching[0] : undefined;
  const base = (title: string) => normalize(withoutGuest(title));
  const alternatives = hits.filter(
    (hit) =>
      base(hit.title) === base(track.title) &&
      normalize(hit.artist) === normalize(track.artist.split(", ")[0]),
  );
  return alternatives.length === 1 ? alternatives[0] : undefined;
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
  const timed = parseLrc(source);
  const lines =
    source && !timed.length
      ? source.split(/\r\n?|\n/).map((text): Line => ({ text }))
      : timed;
  const unique = [...new Map(notes.map((n) => [n.id, n])).values()];
  const aligned = align(lines, unique);
  const ordered = source ? [...new Set(aligned.flat())] : unique;
  const numbers = new Map(ordered.map((n, i) => [n.id, i + 1]));
  return { lines, aligned, ordered, numbers, timed: timed.length > 0 };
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
