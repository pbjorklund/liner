import { albumTitle, catalog, normalize } from "./catalog.ts";
import { songRank, type Track } from "./timing.ts";
import {
  validLrc,
  validators,
  type CachedLyrics,
  type LookupResult,
  type RecordDetails,
  type Revision,
} from "./lyricsCache.ts";

export type Recording = Pick<Track, "title" | "artist" | "album" | "duration">;
type Summary = RecordDetails & {
  id: number;
  instrumental: boolean;
  hasSyncedLyrics: boolean;
  hasPlainLyrics: boolean;
};
type Request =
  | { track: Recording; revision?: Revision }
  | { track: Pick<Recording, "artist" | "title">; search: true };
export type Lookup = (
  payload: Request,
) => Promise<(LookupResult & { candidates?: Summary[] }) | null>;

const otherTake =
  /\b(live|demos?|rehearsals?|remix(?:es)?|acoustic|karaoke|instrumental|unplugged)\b/i;
const tolerance = 3000;
function relatedAlbum(track: Recording, row: RecordDetails) {
  const album = normalize(albumTitle(track.album));
  return !!album && album === normalize(albumTitle(row.albumName));
}
function fits(track: Recording, row: RecordDetails) {
  if (
    typeof row.trackName !== "string" ||
    typeof row.artistName !== "string" ||
    typeof row.albumName !== "string"
  )
    return 0;
  if (
    track.duration > 0 &&
    (!Number.isFinite(row.duration) ||
      !(row.duration > 0) ||
      Math.abs(track.duration - row.duration * 1000) > tolerance)
  )
    return 0;
  if (
    !relatedAlbum(track, row) &&
    (otherTake.test(row.albumName) || otherTake.test(track.album))
  )
    return 0;
  return songRank(track, { title: row.trackName, artist: row.artistName });
}

// A compilation can carry the same performance. Never rely on length alone,
// or switch releases with no clock to check against.
function rank(track: Recording, row: Summary) {
  if (
    !Number.isSafeInteger(row.id) ||
    row.id <= 0 ||
    row.instrumental !== false
  )
    return;
  const song = fits(track, row);
  if (!song) return;
  const same =
    !!track.album && normalize(track.album) === normalize(row.albumName);
  const related = relatedAlbum(track, row);
  if (!related && !track.duration) return;
  const delta = track.duration
    ? Math.abs(track.duration - row.duration * 1000)
    : 0;
  // Sort by exact credits, then album, then distance. One improvement in
  // either category outweighs the entire range of the following category.
  const album = Number(same) + Number(related);
  return (song * 3 + album) * (tolerance + 1) - delta;
}

function uniqueBest(track: Recording, rows: Summary[]) {
  let best = 0,
    selected: Summary | undefined;
  for (const row of rows) {
    const priority = rank(track, row);
    if (!priority) continue;
    if (priority === best && selected?.id !== row.id) selected = undefined;
    if (priority <= best) continue;
    selected = row;
    best = priority;
  }
  return selected;
}

export function bestEdition(
  track: Recording,
  rows: Summary[],
  havePlain: boolean,
) {
  const timed = uniqueBest(
    track,
    rows.filter((r) => r?.hasSyncedLyrics === true),
  );
  if (timed || havePlain) return timed;
  // Even when two timed editions tie, a unique album text is still useful.
  return uniqueBest(
    track,
    rows.filter(
      (r) => r?.hasSyncedLyrics === false && r.hasPlainLyrics === true,
    ),
  );
}

function matches(track: Recording, result: LookupResult | null, id?: number) {
  if (!result || result.unchanged) return result;
  if (id && result.id !== id) return null;
  if (result.recording && !fits(track, result.recording)) return null;
  return result;
}

async function alternate(
  track: Recording,
  request: Lookup,
  active: () => boolean,
  plain: boolean,
  skip?: number,
) {
  const { artist, title } = catalog(track);
  const search = await request({ track: { artist, title }, search: true });
  const rows = search?.candidates;
  if (!active() || !Array.isArray(rows)) return;
  const row = bestEdition(track, rows, plain);
  if (!row || row.id === skip) return;
  const reply = await request({
    track: { artist, title, album: track.album, duration: track.duration },
    revision: { id: row.id },
  });
  const result = matches(track, reply, row.id);
  if (!result?.recording || result.recording.albumName !== row.albumName)
    return;
  if (validLrc(result.syncedLyrics) || !plain) return result;
}

function complete(saved: CachedLyrics | undefined, first: LookupResult | null) {
  return (saved && !saved.plain) || validLrc(first?.syncedLyrics);
}

// Most plays need one request. Search only metadata on a miss, then load one
// verified recording by ID. Failures must not discard the album's plain text.
export async function lookupLyrics(
  track: Recording,
  saved: CachedLyrics | undefined,
  request: Lookup,
  active: () => boolean,
) {
  const { artist, title, full } = catalog(track);
  if (!normalize(title) || !normalize(artist)) return null;
  const revision = validators(saved);
  const query = {
    artist: full,
    title,
    album: track.album,
    duration: track.duration,
  };
  const first = matches(
    track,
    await request({ track: query, revision }),
    revision?.id,
  );
  if (complete(saved, first) || !active()) return first;
  const plain = !!(saved?.plain || first?.plainLyrics);
  try {
    return (
      (await alternate(
        track,
        request,
        active,
        plain,
        first?.id ?? revision?.id,
      )) ?? first
    );
  } catch (error) {
    if (!plain) throw error;
    return first;
  }
}
