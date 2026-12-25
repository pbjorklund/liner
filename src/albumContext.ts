import { invoke } from "@tauri-apps/api/core";
import { normalize, type Note, type Song, type Track } from "./timing.ts";
import type {
  AlbumContext,
  ContextCache,
  Details,
  SongContext,
} from "./contextCache.ts";

type Publish = (row: SongContext, message?: string) => void;
export const searchGenius = (query: string) =>
  invoke<Song[]>("genius", { query });
function unavailable(reason: unknown) {
  return /rate limit|429|rejected access|cannot reach|not connected/i.test(
    String(reason),
  );
}
function correctAlbum(name: string, details?: Details) {
  const returned = details?.albumName || details?.name;
  return !name || !returned || normalize(name) === normalize(returned);
}

// A failed request never invalidates the other half of a song.
async function loadSong(
  cache: ContextCache,
  saved: SongContext,
  publish?: Publish,
) {
  let row = saved;
  let stop = false;
  let message: string | undefined;
  async function merge(part: Partial<SongContext>) {
    if (!cache.active()) return;
    row = { ...row, ...part };
    if (
      part.summary?.albumId &&
      saved.summary?.albumId !== part.summary.albumId
    )
      row.album = undefined;
    publish?.(row, message);
    await cache.putSong(row);
  }
  const id = saved.song.id;
  const notes = invoke<Note[]>("genius", { song: id })
    .then((items) => {
      if (!Array.isArray(items)) throw Error("No annotation response.");
      if (!items.length) message = "No annotations yet.";
      return merge({ notes: items });
    })
    .catch((reason) => {
      if (unavailable(reason)) stop = true;
      if (!row.notes?.length) message = String(reason);
    });
  const summary = invoke<Details>("genius", { overview: id })
    .then((details) => {
      if (details && !Array.isArray(details))
        return merge({ summary: details });
    })
    .catch((reason) => {
      if (unavailable(reason)) stop = true;
    });
  await Promise.all([notes, summary]);
  if (cache.active()) publish?.(row, message);
  return { row, stop };
}

async function albumDetails(
  track: Track,
  id: number,
  previous: AlbumContext | undefined,
) {
  const album = previous?.id === id ? { ...previous } : { id };
  try {
    const details = await invoke<Details>("genius", { album: id });
    if (
      details &&
      !Array.isArray(details) &&
      correctAlbum(track.album, details)
    )
      album.details = details;
  } catch (error) {
    if (unavailable(error)) return;
  }
  return album;
}

async function albumSongs(album: AlbumContext) {
  try {
    const tracks = await invoke<Song[]>("genius_album_tracks", {
      album: album.id,
    });
    if (Array.isArray(tracks) && tracks.length)
      return [...new Map(tracks.map((song) => [song.id, song])).values()];
  } catch (error) {
    if (unavailable(error)) return;
  }
  return album.tracks;
}

async function fillAlbum(
  cache: ContextCache,
  tracks: Song[],
  current: number,
  albumId: number,
) {
  const gaps: SongContext[] = [],
    known: SongContext[] = [];
  for (const song of tracks) {
    if (!cache.active()) return;
    if (song.id === current) continue;
    const row = (await cache.song(song.id)) ?? { song };
    (row.notes && row.summary ? known : gaps).push(row);
  }
  for (const row of [...gaps, ...known]) {
    // Switches cancel the rest of the queue, not the new foreground lookup.
    await new Promise((resolve) => window.setTimeout(resolve, 500));
    if (!cache.active() || !navigator.onLine) return;
    const result = await loadSong(cache, { ...row, albumId });
    if (result.stop) return;
  }
}

export async function refreshContext(
  track: Track,
  cache: ContextCache,
  saved: SongContext,
  publish: Publish,
) {
  const { row, stop } = await loadSong(cache, saved, publish);
  if (!cache.active() || stop || !correctAlbum(track.album, row.summary))
    return;
  const id = row.summary?.albumId ?? row.albumId;
  if (!id) return;
  const previous = await cache.album(track);
  if (!cache.active()) return;
  const album = await albumDetails(track, id, previous);
  if (!album || !cache.active()) return;
  if (album.details) publish({ ...row, album: album.details });
  await cache.putAlbum(track, album);
  if (!cache.active() || !track.album) return;
  const tracks = await albumSongs(album);
  if (!cache.active() || !tracks) return;
  await cache.putAlbum(track, { ...album, tracks });
  await fillAlbum(cache, tracks, row.song.id, id);
}

export async function cachedContext(
  track: Track,
  cache: ContextCache,
  song: Song,
): Promise<SongContext> {
  const [row, album] = await Promise.all([
    cache.song(song.id),
    cache.album(track),
  ]);
  const id = row?.summary?.albumId ?? row?.albumId;
  const details = id && album?.id === id ? album.details : undefined;
  return { ...row, song, album: details };
}
