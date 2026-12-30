import { catalog } from "./catalog.ts";
import { autoMatch, normalize, type Track, type Song } from "./timing.ts";

export function songQuery(track: Track) {
  const { artist, title } = catalog(track);
  return (artist + " " + title).trim();
}

export async function searchSong(
  track: Track,
  saved: string | null,
  search: (query: string) => Promise<Song[]>,
  isCurrent: () => boolean,
) {
  const { artist, title } = catalog(track);
  if (!normalize(artist) || !normalize(title))
    return { found: [], match: undefined };
  const queries = new Set([
    songQuery(track),
    artist + " " + track.title,
    track.artist + " " + track.title,
  ]);
  const results = new Map<number, Song>();
  for (const query of queries) {
    if (!isCurrent()) break;
    const hits = await search(query);
    for (const hit of hits) results.set(hit.id, hit);
    const found = [...results.values()];
    const match = saved
      ? found.find((h) => String(h.id) === saved)
      : autoMatch(track, found);
    if (match) return { found, match };
  }
  // A translation may be the only result for a search that includes credits.
  const primary = normalize(artist);
  const sameArtist = (hit: Song) =>
    normalize(catalog(hit).full) === primary ||
    normalize(hit.artist) === normalize(track.artist);
  if (
    isCurrent() &&
    !queries.has(title) &&
    ![...results.values()].some((hit) => autoMatch(track, [hit]))
  ) {
    const candidates = (await search(title)).filter(sameArtist);
    const combined = [...candidates, ...results.values()];
    const found = [...new Map(combined.map((hit) => [hit.id, hit])).values()];
    const match = saved
      ? found.find((hit) => String(hit.id) === saved)
      : autoMatch(track, found);
    return { found, match };
  }
  // Never silently replace a user's saved choice with a different recording.
  return { found: [...results.values()], match: undefined };
}
