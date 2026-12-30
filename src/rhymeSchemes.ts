import type { Occurrence } from "./barRhymes.ts";

export type Scheme = {
  name: string;
  letters: string;
  keys: string[];
  first: number;
  last: number;
};

// A dash means no supported partner here, not a guessed pronunciation.
const names = new Map([
  ["AA", "Couplet"],
  ["AAA", "Triplet"],
  ["AAAA", "Monorhyme"],
  ["AABB", "Couplets"],
  ["ABAB", "Alternating"],
  ["ABBA", "Enclosed"],
  ["–A–A", "Even lines"],
  ["A–A–", "Odd lines"],
  ["AABBA", "Limerick rhyme"],
  ["ABCABC", "Repeated thirds"],
  ["ABABCC", "Alternating + couplet"],
  ["AABCCB", "Tail rhyme"],
]);

function ending(words: Occurrence[]) {
  const marked = words.filter((w) => w.whole.some((u) => u.changed.ending));
  if (marked.length) return marked.length === 1 ? marked[0] : undefined;
  return words.findLast((w) => w.ending);
}

function describe(words: (Occurrence | undefined)[], first: number) {
  const spellings = new Map<string, Set<string>>();
  for (const word of words) {
    if (!word?.key) continue;
    const group = spellings.get(word.key) ?? new Set<string>();
    group.add(word.key.startsWith("@") ? word.units[0].id : word.text);
    spellings.set(word.key, group);
  }
  const keys = words.map((w) =>
    w && (spellings.get(w.key)?.size ?? 0) > 1 ? w.key : "",
  );
  const sounds = [...new Set(keys.filter(Boolean))];
  const letters = keys
    .map((key) => (!key ? "–" : "ABC"[sounds.indexOf(key)]))
    .join("");
  const name = names.get(letters);
  if (!name) return;
  return { name, letters, keys, first, last: first + words.length - 1 };
}

// Score complete sound patterns above fragments. A pickup line must not
// shift every later quatrain. Only look ahead six lines, never across rests.
function section(
  result: Map<number, Scheme>,
  lines: Occurrence[][],
  start: number,
  stop: number,
) {
  const ends = lines.slice(start, stop).map(ending);
  const scores = new Array<number>(ends.length + 1).fill(0);
  const choices = new Map<number, Scheme>();
  for (let i = ends.length - 2; i >= 0; i--) {
    scores[i] = scores[i + 1];
    for (const n of [2, 3, 4, 5, 6]) {
      if (i + n > ends.length) break;
      const scheme = describe(ends.slice(i, i + n), start + i);
      if (!scheme) continue;
      const matched = scheme.keys.filter(Boolean).length;
      const score = matched * 10 + (matched === n ? n - 1 : 0) + scores[i + n];
      if (score <= scores[i]) continue;
      choices.set(i, scheme);
      scores[i] = score;
    }
  }
  for (let i = 0; i < ends.length;) {
    const scheme = choices.get(i);
    if (!scheme) {
      i++;
      continue;
    }
    for (; start + i <= scheme.last; i++) result.set(start + i, scheme);
  }
}

export function schemes(lines: Occurrence[][]) {
  const result = new Map<number, Scheme>();
  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i],
      number = line[0]?.whole[0].line;
    // Concurrent voices aren't consecutive lines. A section heading or
    // instrumental break also ends the run, without changing source IDs.
    if (
      line.length &&
      number !== lines[i - 1]?.[0]?.whole[0].line &&
      number !== lines[i + 1]?.[0]?.whole[0].line &&
      !/^\[.+\]$/.test(
        line
          .map((w) => w.whole.map((u) => u.text).join(""))
          .join("")
          .trim(),
      )
    )
      continue;
    if (start < i) section(result, lines, start, i);
    start = i + 1;
  }
  if (start < lines.length) section(result, lines, start, lines.length);
  return result;
}
