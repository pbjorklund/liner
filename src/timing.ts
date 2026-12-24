export type Line = { at: number; text: string };
export type Note = {
  id: number;
  fragment: string;
  body: string;
  author: string | null;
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
  art?: string;
};
export function parseLrc(source: string): Line[] {
  const offset = Number(source.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0);
  const timed = source
    .split(/\r?\n/)
    .flatMap((row) => {
      const stamps = [...row.matchAll(/\[(\d+):([0-5]\d(?:\.\d+)?)\]/g)];
      const text = row
        .slice((stamps.at(-1)?.index ?? 0) + (stamps.at(-1)?.[0].length ?? 0))
        .replace(/<\d+:\d+(?:\.\d+)?>/g, "")
        .trim();
      return stamps.map(([, min, sec]) => ({
        at: Math.round((Number(min) * 60 + Number(sec)) * 1000) - offset,
        text,
      }));
    })
    .sort((a, b) => a.at - b.at);
  const lines: Line[] = [];
  for (const row of timed) {
    const prev = lines.at(-1);
    if (prev?.at === row.at) {
      if (row.text && row.text !== prev.text)
        prev.text = [prev.text, row.text].filter(Boolean).join("\n");
    } else lines.push(row);
  }
  return lines;
}
export const normalize = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}|['’]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
export function autoMatch(track: Track, hits: Song[]) {
  const matching = hits.filter(
    (hit) =>
      normalize(hit.title) === normalize(track.title) &&
      normalize(hit.artist) === normalize(track.artist.split(", ")[0]),
  );
  if (matching.length) return matching.length === 1 ? matching[0] : undefined;
  // SONE may put featured artists in the title while Genius lists them separately.
  const base = (title: string) =>
    normalize(
      title.replace(
        /\s*[(\[](?:feat\.?|ft\.?|featuring)\s+[^)\]]+[)\]]\s*$/i,
        "",
      ),
    );
  const alternatives = hits.filter(
    (hit) =>
      base(hit.title) === base(track.title) &&
      normalize(hit.artist) === normalize(track.artist.split(", ")[0]),
  );
  return alternatives.length === 1 ? alternatives[0] : undefined;
}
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
