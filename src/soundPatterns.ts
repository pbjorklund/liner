import type { Occurrence } from "./barRhymes.ts";

type Add = (key: string, group: Occurrence[]) => void;

// Three perfect rhymes are already explained by their ending. Assonance
// needs different tails; consonance needs at least two different vowels.
function supported(sound: string, words: Occurrence[]) {
  const keys = new Set(words.map((w) => w.key));
  if (sound.startsWith("vowel:")) return keys.size >= 3;
  if (sound.startsWith("coda:") && keys.size < 2) return false;
  return new Set(words.map((w) => w.text)).size >= 3;
}
function accent(sound: string, word: Occurrence) {
  if (sound.startsWith("coda:")) return word.whole.at(-1)!;
  return sound.startsWith("vowel:") ? word.units[0] : word.whole[0];
}
// Require three distinct words in a compact run.
function clusters(
  line: Occurrence[],
  key: (word: Occurrence) => string,
  add: Add,
) {
  const recent = new Map<string, number[]>();
  for (const [i, word] of line.entries()) {
    const sound = key(word);
    if (!sound) continue;
    const indices = (recent.get(sound) ?? []).filter((j) => i - j < 6);
    indices.push(i);
    recent.set(sound, indices);
    if (indices.length < 3) continue;
    const members = indices.map((j) => line[j]);
    if (!supported(sound, members)) continue;
    add(
      sound,
      members.map((w) => ({
        ...w,
        units: [accent(sound, w)],
      })),
    );
  }
}

// A recurring line opening or close can be separated by any number of
// different words. Don't call two chance occurrences a refrain.
function edges(lines: Occurrence[][], index: number, add: Add) {
  let run: Occurrence[] = [];
  function flush() {
    if (run.length >= 3)
      add(
        (index ? "close:" : "start:") + run[0].text,
        run.map((w) => ({ ...w, units: w.whole })),
      );
    run = [];
  }
  for (const line of lines) {
    const word = line.at(index);
    if (
      !word ||
      (!word.onset && !word.key) ||
      word.whole[0].changed.family?.startsWith("@")
    ) {
      flush();
      continue;
    }
    if (
      word.text !== run[0]?.text ||
      word.whole[0].line === run.at(-1)?.whole[0].line
    )
      flush();
    run.push(word);
  }
  flush();
}

export function soundPatterns(lines: Occurrence[][], add: Add) {
  for (const line of lines) {
    clusters(line, (w) => (w.onset ? "onset:" + w.onset : ""), add);
    clusters(
      line,
      (w) => {
        const tail = w.key.match(/[01] ((?:[A-Z]+ )+[A-Z]+)$/)?.[1];
        return tail ? "coda:" + tail : "";
      },
      add,
    );
    clusters(
      line,
      (w) => {
        const vowel = w.key.match(/^([A-Z]+)1(?: |$)/)?.[1];
        return vowel ? "vowel:" + vowel : "";
      },
      add,
    );
  }
  edges(lines, 0, add);
  edges(lines, -1, add);
}

// A single changed consonant between the stress and the unstressed tail
// can preserve a multi-syllable rhyme. Keep the final vowel and coda intact.
export function slantKeys(word: Occurrence) {
  const sounds = word.key.split(" ");
  if (!/^[A-Z]+1$/.test(sounds[0])) return [];
  const keys: string[] = [];
  if (/^[A-Z]+$/.test(sounds.at(-1)!))
    keys.push(sounds.slice(0, -1).join(" ") + " *");
  const last = sounds.findLastIndex((s) => s.endsWith("0"));
  for (let i = 1; i < last; i++) {
    if (!/^[A-Z]+$/.test(sounds[i])) continue;
    const masked = sounds.slice();
    masked[i] = "*";
    keys.push(masked.join(" "));
  }
  return keys;
}
