import type { Phrase, Unit } from "./barLyrics.ts";
import { schemes, type Scheme } from "./rhymeSchemes.ts";
import { slantKeys, soundPatterns } from "./soundPatterns.ts";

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
  /^(the|a|an|in|to|of|and|i|on|for|or|is|it|at|that|as|be|with|my|you|it's|its|we|he|she|they|are|was|but|so|if|from|when|then|this|your|our|his|her|their)$/;

export type Occurrence = {
  onset: string;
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
  const patterns = new Set(
    choices.map((v) => v.replace(/[^012]/g, "").replaceAll("2", "1")),
  );
  const [stress] = patterns;
  if (patterns.size !== 1 || stress.length !== units.length) return units;
  const start = stress.lastIndexOf("1");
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
      prev.ending = prev.ending || unit.ending;
    } else
      words.push({
        units: [unit],
        whole: [],
        prefix: "",
        onset: "",
        text: unit.text,
        ending: unit.ending,
        line: unit.voice,
        key: "",
      });
  }
  for (const word of words) analyzeWord(word, dict);
  return words;
}
function analyzeWord(w: Occurrence, dict: Dictionary) {
  const change = w.units[0].changed;
  const options = pronunciations(dict, w.text);
  w.whole = w.units;
  const sounds = change.pronunciation ? [change.pronunciation] : options;
  w.prefix = agreed(sounds, opening);
  w.onset = agreed(
    sounds,
    (phones) => phones.match(/^[A-Z]+ /)?.[0].trim() ?? "",
  );
  const manual = override(w.units[0]);
  w.key = manual ?? soundKey(options, change.pronunciation);
  w.text = clean(w.text);
  // Avoid painting repeated function words throughout a verse.
  if (manual !== undefined || common.test(w.text)) w.onset = "";
  if (!w.ending && manual === undefined && common.test(w.text)) w.key = "";
  if (manual === undefined) w.units = rhymeTail(w.units, sounds);
}
function agreed(sounds: string[], key: (value: string) => string) {
  const values = new Set(sounds.map(key));
  return values.size === 1 ? [...values][0] : "";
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
  schemes: Map<number, Scheme>;
  examples: Map<string, string[]>;
  endings: Set<string>;
};
function assign(result: RhymeMap, key: string, words: Iterable<Occurrence>) {
  if (!result.colors.has(key))
    result.colors.set(key, palette[result.colors.size % palette.length]);
  const examples = result.examples.get(key) ?? [];
  result.examples.set(key, examples);
  for (const w of words) {
    if (examples.length < 4 && !examples.includes(w.text))
      examples.push(w.text);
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
}
// Prefer a shared sequence over two unrelated one-word matches. Keep the
// individual families when the words also rhyme elsewhere in the passage.
function compounds(result: RhymeMap, lines: Occurrence[][]) {
  const pairs: Occurrence[][] = [];
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const first = line[i - 1],
        second = line[i];
      if (
        first.key &&
        second.key &&
        first.key !== second.key &&
        automatic(first) &&
        automatic(second)
      )
        pairs.push([first, second]);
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
  const byPrefix = new Map<string, Occurrence[]>();
  for (const word of words)
    for (const key of slantKeys(word)) {
      const list = byPrefix.get(key) ?? [];
      list.push(word);
      byPrefix.set(key, list);
    }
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
    if (first.text && !common.test(first.text) && next - i >= 2) {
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
        if (phrase.every((w) => common.test(w.text))) continue;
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

// A returning, distinctive word can frame a verse even when it isn't
// repeated back to back. Leave a repeated phrase or an exact rhyme first.
function motifs(result: RhymeMap, words: Occurrence[]) {
  const groups = groupBy(words, (w) =>
    automatic(w) && w.text.length >= 6 && w.whole.length > 1 ? w.text : "",
  );
  for (const [text, group] of groups) {
    if (group.at(-1)!.line - group[0].line < 2) continue;
    if (
      group.every((w) =>
        result.families
          .get(w.whole[0].id)
          ?.some((k) => k.startsWith("repeat:")),
      )
    )
      continue;
    assign(
      result,
      "motif:" + text,
      group.map((w) => ({ ...w, units: w.whole })),
    );
  }
}
function emptyMap(): RhymeMap {
  return {
    families: new Map(),
    colors: new Map(),
    schemes: new Map(),
    examples: new Map(),
    endings: new Set(),
  };
}
function matchingFamilies(
  words: Occurrence[],
  lines: Occurrence[][],
  filter: Filter,
  near: boolean,
) {
  const result = emptyMap();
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
    if (
      filter !== "internal" &&
      new Set(group.filter((w) => w.ending).map((w) => w.text)).size > 1
    )
      result.endings.add(key);
  }
  if (near) nearMatches(result, words, filter);
  if (filter !== "ends") {
    soundPatterns(lines, (key, group) => assign(result, key, group));
    motifs(result, words);
  }
  return result;
}
function schemePriority(
  word: Occurrence,
  unit: Unit,
  patterns: Map<number, Scheme>,
  families: RhymeMap["families"],
) {
  if (!word.ending || !families.get(unit.id)?.[0].startsWith("repeat:")) return;
  const scheme = patterns.get(unit.voice);
  return scheme && scheme.keys[unit.voice - scheme.first];
}
export function rhymes(
  phrases: Phrase[],
  dict: Dictionary,
  filter: Filter,
  near = false,
): RhymeMap {
  if (filter === "off") return emptyMap();
  const lines = phrases.map((p) => occurrences(p, dict));
  const words = lines.flat();
  const all = matchingFamilies(words, lines, "both", near);
  const { families, examples, endings } =
    filter === "both" ? all : matchingFamilies(words, lines, filter, near);
  const patterns =
    filter === "internal" ? new Map<number, Scheme>() : schemes(lines);
  for (const word of words)
    for (const unit of word.whole) {
      const preferred =
        unit.changed.family ?? schemePriority(word, unit, patterns, families);
      const keys = families.get(unit.id);
      if (preferred && keys && keys.indexOf(preferred) > 0)
        families.set(unit.id, [
          preferred,
          ...keys.filter((k) => k !== preferred),
        ]);
    }
  return {
    ...all,
    families,
    examples,
    endings,
    schemes: patterns,
  };
}
