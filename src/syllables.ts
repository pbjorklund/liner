import { pronunciations, type Dictionary } from "./barRhymes.ts";

// CMU supplies vowel nuclei and stress, not character offsets. Map those
// sounds back onto the original spelling, never onto a respelled lyric.
const onset =
  /(?:sch|scr|shr|spl|spr|squ|str|thr|bl|br|ch|cl|cr|dr|dw|fl|fr|gl|gr|ph|pl|pr|qu|sc|sh|sk|sl|sm|sn|sp|st|sw|th|tr|tw|wh|wr|[a-z])$/;
const vowels = /[aeiouy]/g;

type Nucleus = { at: number; likelihood: number };
function likelihood(s: string, at: number) {
  const tail = s.slice(at);
  if (at && s[at - 1] === "q" && s[at] === "u") return 0;
  if (at === 0 && /^y[aeiou]/.test(s)) return 0;
  if (
    /^e(?:thing|light|ment|time|where|side|one|body|rything|rybody)/.test(
      tail,
    ) &&
    at > 1
  )
    return 1;
  if (/^es$/.test(tail) && /(?:ch|sh|[sczx])es$/.test(s)) return 7;
  if (at && /^e(?:d|s)?$/.test(tail) && !/[^aeiouy]le$/.test(s)) return 1;
  if (/^i(?:on|al|ous)/.test(tail)) return 2;
  return clusterLikelihood(s, at);
}
function clusterLikelihood(s: string, at: number) {
  if (at && /[aeiouy]/.test(s[at - 1])) {
    if (s[at] === s[at - 1]) return 0;
    return /^(ia|io|ua|eo)/.test(s.slice(at - 1)) ? 5 : 3;
  }
  return 10;
}
function nuclei(s: string, count: number) {
  const found: Nucleus[] = [];
  for (const match of s.matchAll(vowels)) {
    const at = match.index;
    found.push({ at, likelihood: likelihood(s, at) });
  }
  if (!count) {
    // Unknown names and slang: keep diphthongs and silent endings together.
    return found.filter((n) => n.likelihood >= 5).map((n) => n.at);
  }
  if (found.length < count) return [];
  return found
    .sort((a, b) => b.likelihood - a.likelihood)
    .slice(0, count)
    .map((n) => n.at)
    .sort((a, b) => a - b);
}
function cut(s: string, left: number, right: number, previous?: string) {
  const middle = s.slice(left + 1, right);
  if (!middle) return right;
  if (s.slice(right - 2) === "thing") return right - 2;
  if (s.slice(right) === "ing" && !/(.)\1$/.test(middle)) return right;
  if (s.slice(right - 1) === "le") return Math.max(left + 1, right - 2);
  if (
    previous &&
    /^(?:EH|IH|AE|AH|AA)1$/.test(previous) &&
    /^[bcdfgklmnprstvxz]$/.test(middle)
  )
    return right;
  if (/^(tion|sion|cial|tial)/.test(s.slice(right - 2))) return right - 2;
  const cluster = middle.match(onset)?.[0] ?? "";
  return right - cluster.length;
}

export type Syllable = { start: number; stress?: number };
export function syllables(
  text: string,
  dict: Dictionary,
  chosen?: string,
): Syllable[] {
  const phones = chosen ?? pronunciations(dict, text)[0];
  const nucleiSounds = phones?.match(/[A-Z]+[012]/g) ?? [];
  const stress = nucleiSounds.map((sound) => Number(sound.at(-1)));
  const word = text.toLowerCase();
  const single = [{ start: 0, stress: stress[0] }];
  if (stress.length === 1 || word.length > 96 || !/^[a-z'’]+$/.test(word))
    return single;
  const positions = nuclei(word, stress.length);
  // Syllabic consonants, e.g. the final -m in rhythm.
  if (
    !positions.length &&
    stress.length === 2 &&
    /[bcdfghjklmnpqrstvwxz]m$/.test(word)
  )
    return [...single, { start: word.length - 1, stress: stress[1] }];
  if (positions.length < 2) return single;
  const pieces = [...single];
  for (let i = 1; i < positions.length; i++) {
    const start = cut(
      word,
      positions[i - 1],
      positions[i],
      nucleiSounds[i - 1],
    );
    if (start > pieces.at(-1)!.start && start < word.length)
      pieces.push({ start, stress: stress[i] });
  }
  return pieces;
}
