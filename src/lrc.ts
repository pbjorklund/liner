import type { CueLine, Segment } from "./timing.ts";

const time = (min: string, sec: string) =>
  Math.round((Number(min) * 60 + Number(sec.replace(",", "."))) * 1000);
const inline = /<(\d{1,6}):([0-5]\d(?:[.,]\d+)?)>/g;
function inlineTimes(
  raw: string,
  offset: number,
  stripped: string,
  start: number,
) {
  const parts: Segment[] = [];
  let removed = 0;
  const head = stripped.length - stripped.trimStart().length;
  const length = stripped.trim().length;
  for (const stamp of raw.matchAll(inline)) {
    const at = time(stamp[1], stamp[2]) - offset;
    const from = Math.max(0, stamp.index - removed - head);
    removed += stamp[0].length;
    const prev = parts.at(-1);
    if (prev && (prev.at > at || prev.from >= from)) return { segments: [] };
    if (from >= length) {
      if (prev) prev.end = at;
      else if (length && at > start) return { segments: parts, close: at };
      break;
    }
    parts.push({ from, at });
  }
  return { segments: parts };
}
export function groupsOf(source: string, fine: boolean) {
  const offset = Number(source.match(/\[offset:([+-]?\d{1,9})\]/i)?.[1] ?? 0);
  const groups: { at: number; cue: CueLine; after: CueLine[] }[] = [];
  const intro: CueLine[] = [];
  let tail = intro;
  for (const raw of source.split(/\r\n?|\n/)) {
    const row = raw.trim();
    if (
      !row ||
      /^\[(?:ar|al|ti|au|by|length|offset|re|ve|tool|id|la|encoding|bpm|meter|time_signature):[^\]]*\]$/i.test(
        row,
      )
    )
      continue;
    const pattern = /\[(\d{1,6}):([0-5]\d(?:[.,]\d+)?)\]/g;
    const stamps = [...row.matchAll(pattern)];
    const clean = row.replace(pattern, "");
    const stripped = clean.replace(inline, "");
    const text = stripped.trim();
    if (!stamps.length) {
      if (text) tail.push({ text, segments: [], line: 0 });
      continue;
    }
    for (const [, m, s] of stamps) {
      const at = time(m, s) - offset;
      tail = [];
      groups.push({
        at,
        cue: {
          at,
          text,
          line: 0,
          ...(fine && stamps.length === 1
            ? inlineTimes(clean, offset, stripped, at)
            : { segments: [] }),
        },
        after: tail,
      });
    }
  }
  return { groups, intro, offset };
}
