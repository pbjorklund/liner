import { phrases } from "../src/barLyrics.ts";
import { cues } from "../src/timing.ts";

// Authored syllable cues for the silent Half Past Two animation, in ms
// relative to each line. These are fixture data, not a timing heuristic.
const starts = [
  [0, 250, 500, 1000, 1375, 1500, 2000, 2375, 2750, 3000],
  [0, 250, 500, 1000, 1500, 1750, 2000, 2500, 2750, 3000],
  [0, 375, 625, 1000, 1250, 1500, 1750, 2250, 2750, 3000],
  [0, 500, 1125, 1500, 1750, 2000, 2375, 2500, 3000, 3250],
  [0, 250, 750, 1000, 1750, 2000, 2250, 2500, 3000, 3500],
  [0, 250, 1000, 1375, 1500, 1750, 2500, 2750, 3000],
  [0, 500, 1000, 1500, 1750, 2000, 2250, 2500, 2875, 3000],
  [0, 250, 500, 1000, 1375, 1500, 2000, 2500, 2750, 3250],
  [0, 250, 500, 1000, 1750, 2000, 2250, 2500, 2750, 3000],
  [0, 500, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2875, 3000],
  [0, 250, 750, 1000, 1250, 1500, 2000, 2250, 2750, 3000],
  [0, 250, 500, 1000, 1250, 1500, 1750, 2000, 2500, 2750, 3000],
  [0, 500, 875, 1000, 1500, 1750, 2000, 2500, 2875, 3000],
  [0, 250, 500, 1000, 1375, 1500, 1750, 2000, 2750, 3000],
  [0, 250, 500, 1000, 1500, 1750, 2000, 2500, 2750, 3000],
  [0, 250, 750, 1000, 1500, 1750, 2250, 2500, 2875, 3000],
  [0, 250, 500, 1000, 1375, 1500, 2000, 2500, 2750, 3000],
  [0, 250, 500, 1000, 1500, 1750, 2000, 2250, 2750, 3000],
];

function stamp(ms) {
  const seconds = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
  return `${Math.floor(ms / 60000)}:${seconds}`;
}

export function previewLyrics(lrc, dictionary) {
  const { voices } = cues(lrc);
  if (voices.length !== starts.length)
    throw Error("Update the preview cue sheet");
  return phrases(voices, {}, dictionary)
    .map(({ units }, i) => {
      const at = voices[i].at;
      const times = starts[i];
      if (units.length !== times.length)
        throw Error(`Check preview line ${i + 1}`);
      const text = units
        .map((unit, j) => `<${stamp(at + times[j])}>${unit.text}`)
        .join("");
      return `[${stamp(at)}]${text}`;
    })
    .join("\n");
}
