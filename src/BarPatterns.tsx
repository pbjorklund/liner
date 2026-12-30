import type { CueLine } from "./timing.ts";
import type { RhymeMap } from "./barRhymes.ts";
import type { Hit, Unit } from "./barLyrics.ts";
import { floorIndex, type Page, type Row } from "./barRows.ts";

function kind(key: string, map: RhymeMap) {
  if (key.startsWith("motif:")) return "Recurring word";
  if (key.startsWith("repeat:")) return "Repeated phrase";
  if (key.startsWith("prefix:")) return "Matching opening";
  if (key.startsWith("onset:")) return "Alliteration";
  if (key.startsWith("vowel:")) return "Assonance";
  if (key.startsWith("coda:")) return "Consonance";
  if (key.startsWith("start:")) return "Repeated opening";
  if (key.startsWith("close:")) return "Repeated ending";
  if (key.startsWith("near:")) return "Near rhyme";
  if (key.startsWith("@")) return "Linked by you";
  if (key.includes("|")) return "Compound rhyme";
  if (key.includes("0")) return "Multisyllabic rhyme";
  return map.endings.has(key) ? "End rhyme" : "Internal rhyme";
}
function example(key: string, map: RhymeMap) {
  return key.startsWith("repeat:")
    ? key.slice(7)
    : map.examples.get(key)?.join(" · ");
}
export function spoken(
  unit: Unit,
  row: Row,
  hit: Hit & { beat: number },
  keys: string[],
  map: RhymeMap,
) {
  const family = keys
    .map((key) => {
      if (key.startsWith("repeat:"))
        return " · repeated phrase " + key.slice(7);
      if (key.startsWith("prefix:"))
        return " · matching opening " + key.slice(7);
      return " · " + kind(key, map) + " · " + example(key, map);
    })
    .join("");
  const source = hit.origin === "estimated" ? "estimated " : "";
  const position =
    " · beat " +
    hit.beat +
    " · " +
    source +
    Math.round(hit.at) +
    " milliseconds";
  return unit.word + " · bar " + row.number + position + family;
}

// Follow the sounding line, not the measure number. A line can run through
// several bars, or the next voice can enter in the middle of this one.
export function lineStarts(hits: Hit[], lines: CueLine[], offset: number) {
  const starts: { at: number; voice?: number }[] = [];
  for (const hit of hits) {
    const voice = hit.units[0].voice;
    if (starts.at(-1)?.voice !== voice) starts.push({ at: hit.at, voice });
  }
  for (const line of lines)
    if (!line.text && line.at !== undefined)
      starts.push({ at: line.at + offset });
  return starts.sort((a, b) => a.at - b.at);
}
function voiceAt(
  page: Page,
  top: number,
  starts: ReturnType<typeof lineStarts>,
  now?: number,
) {
  if (now !== undefined) {
    const last = starts[floorIndex(starts, now, (s) => s.at)];
    return last && last.at <= now ? last.voice : undefined;
  }
  const row = page.rows[floorIndex(page.rows, top, (r) => r.top)];
  return (
    row.hits[0]?.units[0].voice ??
    starts[floorIndex(starts, row.start, (s) => s.at)]?.voice
  );
}
export function BarPatterns({
  page,
  top,
  starts,
  now,
  matches,
  selected,
}: {
  page?: Page;
  top: number;
  starts: ReturnType<typeof lineStarts>;
  now?: number;
  matches: RhymeMap;
  selected?: string;
}) {
  if (!page || (!matches.schemes.size && !selected)) return null;
  if (selected)
    return (
      <div className="bar-pattern" role="status">
        <strong>{kind(selected, matches)}</strong>
        <span>{example(selected, matches)}</span>
      </div>
    );
  const voice = voiceAt(page, top, starts, now);
  const scheme = voice !== undefined && matches.schemes.get(voice);
  return (
    <div className="bar-pattern">
      {scheme && (
        <>
          <strong
            role="img"
            className="scheme"
            aria-label={"End rhyme: " + scheme.letters.split("").join(" ")}
          >
            {scheme.keys.map((key, i) => (
              <span
                key={i}
                data-tone={matches.colors.get(key)}
                aria-current={voice === scheme.first + i ? "true" : undefined}
              >
                {scheme.letters[i]}
              </span>
            ))}
          </strong>
          <span>{scheme.name}</span>
          <span>
            Lines {scheme.first + 1}–{scheme.last + 1}
          </span>
        </>
      )}
    </div>
  );
}
