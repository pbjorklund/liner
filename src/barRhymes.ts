import type { Phrase, Unit } from "./barLyrics.ts";

export type Dictionary = Record<string, string>;
export type Filter = "both" | "internal" | "ends" | "off";
export const palette = [
  "coral",
  "sky",
  "mint",
  "gold",
  "lilac",
  "rose",
  "aqua",
  "lime",
];
const clean = (s: string) =>
  s
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
export function pronunciations(dict: Dictionary, text: string) {
  let key = clean(text);
  // Elongated spelling can help identify a sound, never its duration.
  if (!Object.hasOwn(dict, key)) {
    const short = key.replace(/(\p{L})\1{2,}/gu, "$1");
    key = Object.hasOwn(dict, short)
      ? short
      : key.replace(/(\p{L})\1{2,}/gu, "$1$1");
  }
  if (!Object.hasOwn(dict, key)) return [];
  const variants = [dict[key]];
  for (let n = 2; dict[key + "(" + n + ")"]; n++)
    variants.push(dict[key + "(" + n + ")"]);
  return variants;
}
function signature(phones: string) {
  const sounds = phones.split(" ");
  const start = sounds.findLastIndex((s) => /[12]$/.test(s));
  return start < 0 ? "" : sounds.slice(start).join(" ").replace(/[12]/g, "1");
}
export function soundKey(choices: string[], chosen?: string) {
  if (chosen) return signature(chosen);
  const keys = new Set(choices.map(signature));
  return keys.size === 1 ? [...keys][0] : "";
}

const common =
  /^(the|a|an|in|to|of|and|i|on|for|or|is|it|at|that|as|be|with|my|you)$/;

type Occurrence = {
  prefix: string;
  whole: Unit[];
  units: Unit[];
  text: string;
  ending: boolean;
  line: number;
  key: string;
};
function rhymeTail(units: Unit[], choices: string[]) {
  if (units.length < 2 || !choices.length) return units;
  // Variant vowels before the stressed syllable need not affect the rhyme.
  const patterns = new Set(choices.map((v) => v.replace(/[^012]/g, "")));
  const [stress] = patterns;
  if (patterns.size !== 1 || stress.length !== units.length) return units;
  const start = Math.max(stress.lastIndexOf("1"), stress.lastIndexOf("2"));
  return start > 0 ? units.slice(start) : units;
}
// Only an unlink or a listener-created link replaces the analyzed sound.
// A confirmed suggestion is a preference among the original matches.
function override(unit: Unit) {
  const { family } = unit.changed;
  return family === "" || family?.startsWith("@") ? family : undefined;
}
function occurrences(p: Phrase, dict: Dictionary) {
  const words: Occurrence[] = [];
  for (const unit of p.units) {
    const prev = words[words.length - 1];
    if (
      unit.part &&
      prev &&
      override(unit) === undefined &&
      override(prev.units[0]) === undefined
    ) {
      prev.units.push(unit);
      prev.text += unit.text;
      prev.ending = unit.ending;
    } else
      words.push({
        units: [unit],
        whole: [],
        prefix: "",
        text: unit.text,
        ending: unit.ending,
        line: unit.voice,
        key: "",
      });
  }
  for (const w of words) {
    const change = w.units[0].changed;
    const options = pronunciations(dict, w.text);
    w.whole = w.units;
    w.prefix = opening(change.pronunciation ?? options[0]);
    const manual = override(w.units[0]);
    w.key = manual ?? soundKey(options, change.pronunciation);
    w.text = clean(w.text);
    // Avoid painting repeated function words throughout a verse.
    if (!w.ending && manual === undefined && common.test(w.text)) w.key = "";
    if (manual === undefined)
      w.units = rhymeTail(
        w.units,
        change.pronunciation ? [change.pronunciation] : options,
      );
  }
  return words;
}
function groupBy<T>(values: T[], key: (v: T) => string) {
  const groups = new Map<string, T[]>();
  for (const v of values) {
    const k = key(v);
    if (!k) continue;
    const list = groups.get(k) ?? [];
    list.push(v);
    groups.set(k, list);
  }
  return groups;
}
type Identity = (w: Occurrence) => string;
// In each direction the two closest distinct spellings suffice. Track
// interior candidates separately: a closer ending can't hide a valid
// internal match. This keeps dense, repeated verses linear in length.
function nearby(
  ordered: Occurrence[],
  linked: Set<Occurrence>,
  identity: Identity,
  interior: boolean,
) {
  let last: Occurrence | undefined, other: Occurrence | undefined;
  for (const w of ordered) {
    const same = last && identity(last) === identity(w);
    const candidate = same ? other : last;
    if (
      (interior || !w.ending) &&
      candidate &&
      Math.abs(w.line - candidate.line) <= 3
    )
      linked.add(w);
    if (interior && w.ending) continue;
    if (!same) other = last;
    last = w;
  }
}
function participants(
  group: Occurrence[],
  filter: Filter,
  identity: Identity = (w) => w.text,
) {
  const ends = group.filter((w) => w.ending);
  const linked = new Set<Occurrence>();
  if (filter !== "internal" && new Set(ends.map(identity)).size > 1)
    for (const e of ends) linked.add(e);
  if (filter !== "ends")
    for (const ordered of [group, [...group].reverse()]) {
      nearby(ordered, linked, identity, false);
      nearby(ordered, linked, identity, true);
    }
  return linked;
}
export type RhymeMap = {
  families: Map<string, string[]>;
  colors: Map<string, string>;
};
function assign(result: RhymeMap, key: string, words: Iterable<Occurrence>) {
  if (!result.colors.has(key))
    result.colors.set(key, palette[result.colors.size % palette.length]);
  for (const w of words)
    for (const u of key.startsWith("prefix:")
      ? w.whole.slice(0, 2)
      : key.startsWith("repeat:")
        ? w.whole
        : w.units) {
      const keys = result.families.get(u.id) ?? [];
      if (!keys.includes(key)) keys.push(key);
      result.families.set(u.id, keys);
    }
}
// Prefer a shared sequence over two unrelated one-word matches. Keep the
// individual families when the words also rhyme elsewhere in the passage.
function compounds(result: RhymeMap, lines: Occurrence[][]) {
  const pairs: Occurrence[][] = [];
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      if (line[i - 1].key && line[i].key) pairs.push([line[i - 1], line[i]]);
    }
  for (const [key, group] of groupBy(pairs, (p) =>
    p.map((w) => w.key).join("|"),
  )) {
    if (group.length < 2) continue;
    const linked = participants(
      group.map((pair) => ({
        ...pair[0],
        text: pair.map((w) => w.text).join(" "),
        units: pair.flatMap((w) => w.units),
        ending: false,
      })),
      "internal",
    );
    if (linked.size) assign(result, key, linked);
  }
}
function nearMatches(result: RhymeMap, words: Occurrence[], filter: Filter) {
  const byPrefix = groupBy(words, (w) =>
    /1(?: [A-Z]+)* [A-Z]+$/.test(w.key)
      ? w.key.slice(0, w.key.lastIndexOf(" "))
      : "",
  );
  for (const group of byPrefix.values()) {
    const byKey = groupBy(group, (w) => w.key);
    for (const [a, first] of byKey)
      for (const [b, second] of byKey) {
        if (a >= b) continue;
        // Pairwise suggestions, never the transitive closure of slant rhymes.
        const members = first.concat(second).sort((a, b) => a.line - b.line);
        const linked = participants(members, filter, (w) => w.key);
        if (linked.size) assign(result, "near:" + a + "|" + b, linked);
      }
  }
}
// An initial sound shared by two different words is not an end rhyme.
// Require two complete vowel sounds, ignoring only their stress marks.
function opening(phones = "") {
  const vowels = [...phones.matchAll(/[012]/g)];
  if (vowels.length < 3) return "";
  return phones.slice(0, vowels[1].index).replace(/[012]/g, "");
}
function prefixes(result: RhymeMap, line: Occurrence[]) {
  for (const [prefix, group] of groupBy(
    line.filter(automatic),
    (w) => w.prefix,
  )) {
    if (new Set(group.map((w) => w.text)).size > 1)
      assign(result, "prefix:" + prefix, group);
  }
}
function runs(result: RhymeMap, line: Occurrence[]) {
  for (let i = 0; i < line.length;) {
    const first = line[i];
    let next = i + 1;
    while (next < line.length && first.text === line[next].text) next++;
    if (first.text && next - i >= 2) {
      const group = line.slice(i, next).filter(automatic);
      if (group.length > 1) assign(result, "repeat:" + first.text, group);
    }
    i = next;
  }
}
function automatic(w: Occurrence) {
  return override(w.units[0]) === undefined;
}

// Search longest phrases first. Ignore punctuation and case, but keep the
// original units so every repeated word retains its own playback onset.
function singlePatterns(result: RhymeMap, lines: Occurrence[][]) {
  const used = new Set<Occurrence>();
  for (const line of lines) {
    runs(result, line);
    prefixes(result, line);
    for (const w of line) {
      if (!w.text || !automatic(w) || result.families.has(w.units[0].id))
        used.add(w);
    }
  }
  return used;
}
function distinctRepeats(group: Occurrence[][], used: Set<Occurrence>) {
  const taken = new Set<Occurrence>();
  let copies = 0;
  for (const phrase of group) {
    if (phrase.some((w) => used.has(w) || taken.has(w))) continue;
    for (const word of phrase) taken.add(word);
    copies++;
  }
  return copies >= 2 ? taken : undefined;
}
function repeats(result: RhymeMap, lines: Occurrence[][]) {
  const used = singlePatterns(result, lines);
  for (let n = 8; n >= 2; n--) {
    const phrases = new Map<string, Occurrence[][]>();
    for (const line of lines) {
      for (let i = 0; i + n <= line.length; i++) {
        const phrase = line.slice(i, i + n);
        if (phrase.some((w) => used.has(w))) continue;
        if (n === 2 && phrase.every((w) => common.test(w.text))) continue;
        const key = phrase.map((w) => w.text).join(" ");
        const group = phrases.get(key) ?? [];
        group.push(phrase);
        phrases.set(key, group);
      }
    }
    for (const [text, group] of phrases) {
      if (group.length < 2) continue;
      const words = distinctRepeats(group, used);
      if (!words) continue;
      assign(result, "repeat:" + text, words);
      words.forEach((w) => used.add(w));
    }
  }
}

function matchingFamilies(
  words: Occurrence[],
  lines: Occurrence[][],
  filter: Filter,
  near: boolean,
) {
  const result: RhymeMap = { families: new Map(), colors: new Map() };
  if (filter !== "ends") {
    repeats(result, lines);
    compounds(result, lines);
  }
  for (const [key, group] of groupBy(words, (w) => w.key)) {
    if (group.length < 2) continue;
    const linked = key.startsWith("@")
      ? new Set(group)
      : participants(group, filter);
    if (linked.size) assign(result, key, linked);
  }
  if (near) nearMatches(result, words, filter);
  return result;
}
export function rhymes(
  phrases: Phrase[],
  dict: Dictionary,
  filter: Filter,
  near = false,
): RhymeMap {
  if (filter === "off") return { families: new Map(), colors: new Map() };
  const lines = phrases.map((p) => occurrences(p, dict));
  const words = lines.flat();
  const all = matchingFamilies(words, lines, "both", near);
  const { families } =
    filter === "both" ? all : matchingFamilies(words, lines, filter, near);
  for (const { units } of phrases)
    for (const unit of units) {
      const preferred = unit.changed.family;
      const keys = families.get(unit.id);
      if (preferred && keys && keys.indexOf(preferred) > 0)
        families.set(unit.id, [
          preferred,
          ...keys.filter((k) => k !== preferred),
        ]);
    }
  return { families, colors: all.colors };
}
