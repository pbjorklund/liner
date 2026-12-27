import {
  autoMatch,
  normalize,
  withoutGuest,
  type Track,
  type Song,
} from "./timing.ts";

export function songQuery(track: Track) {
  return [track.artist.split(", ")[0], withoutGuest(track.title)]
    .join(" ")
    .trim();
}

export async function searchSong(
  track: Track,
  saved: string | null,
  search: (query: string) => Promise<Song[]>,
  isCurrent: () => boolean,
) {
  const artist = track.artist.split(", ")[0];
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
  const title = withoutGuest(track.title);
  const sameArtist = (hit: Song) => normalize(hit.artist) === primary;
  if (
    isCurrent() &&
    primary &&
    title &&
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
