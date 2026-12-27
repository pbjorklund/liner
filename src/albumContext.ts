import { invoke } from "@tauri-apps/api/core";
import { normalize, type Note, type Song, type Track } from "./timing.ts";
import type {
  AlbumContext,
  AlbumIdentity,
  ContextCache,
  Details,
  SongContext,
} from "./contextCache.ts";

type Call = <T>(action: string, value: number) => Promise<T>;
const desktop: Call = (action, value) => {
  if (action === "tracks")
    return invoke("genius_album_tracks", { album: value });
  const key =
    action === "notes" ? "song" : action === "song" ? "overview" : "album";
  return invoke("genius", { [key]: value });
};
type Publish = (row: SongContext, message?: string) => void;
export const searchGenius = (query: string) =>
  invoke<Song[]>("genius", { query });
function unavailable(reason: unknown) {
  return /rate limit|429|HTTP 5\d\d|rejected access|cannot reach|could not reach|not connected|offline|timed out|did not respond|secure connection|connect genius|connection changed/i.test(
    String(reason),
  );
}
function matchesName(expected: string, value?: string) {
  return !expected || !value || normalize(expected) === normalize(value);
}

// Nulls, placeholder descriptions and empty dates are common on a partial reply.
// Keep known values, but never combine two different editions.
function mergeDetails(previous: Details | undefined, reply: Details) {
  const fields = Object.entries(reply).filter(([, value]) => {
    if (typeof value === "number")
      return Number.isSafeInteger(value) && value > 0;
    return typeof value === "string" && !["", "?", "…"].includes(value.trim());
  });
  const next: Details = Object.fromEntries(fields);
  if (!matchesName(previous?.albumName || "", next.albumName)) return next;
  return next.albumId && previous?.albumId && next.albumId !== previous.albumId
    ? next
    : { ...previous, ...next };
}

function identity(track: Track | undefined, row: SongContext): AlbumIdentity {
  return {
    artist: track?.artist || row.song.artist,
    albumArtist:
      track?.albumArtist ||
      (!track?.album ? row.summary?.albumArtist : undefined),
    album: track?.album || row.summary?.albumName || "",
  };
}

function validNote(note: Note) {
  return (
    note &&
    Number.isSafeInteger(note.id) &&
    typeof note.fragment === "string" &&
    typeof note.body === "string" &&
    (note.author == null || typeof note.author === "string") &&
    note.body.trim()
  );
}

// A failed request never invalidates the other half of a song.
async function loadSong(
  cache: ContextCache,
  saved: SongContext,
  call: Call,
  publish?: Publish,
  finished?: Publish,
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
  const notes = call<Note[]>("notes", id)
    .then((items) => {
      if (!Array.isArray(items) || !items.every(validNote))
        throw Error("Unreadable annotations from Genius.");
      if (!items.length && saved.notes?.length) return;
      if (!items.length) message = "No annotations yet.";
      return merge({ notes: items });
    })
    .catch((reason) => {
      if (unavailable(reason)) stop = true;
      if (!row.notes?.length) message = String(reason);
    });
  const summary = call<Details>("song", id)
    .then((details) => {
      if (details && typeof details === "object" && !Array.isArray(details))
        return merge({ summary: mergeDetails(row.summary, details) });
    })
    .catch((reason) => {
      if (unavailable(reason)) stop = true;
      if (!row.summary) message ??= String(reason);
    });
  await Promise.all([notes, summary]);
  if (cache.active()) (finished ?? publish)?.(row, message);
  return { row, stop };
}

async function albumDetails(
  track: AlbumIdentity,
  id: number,
  previous: AlbumContext | undefined,
  call: Call,
) {
  const album = previous?.id === id ? { ...previous } : { id };
  try {
    const details = await call<Details>("album", id);
    if (
      !matchesName(track.album, details?.name) ||
      !matchesName(track.albumArtist || "", details?.artist)
    )
      return;
    if (details && typeof details === "object" && !Array.isArray(details))
      album.details = mergeDetails(album.details, details);
  } catch (error) {
    if (unavailable(error)) return;
  }
  return album;
}

function usable(song: Song) {
  return (
    song &&
    Number.isSafeInteger(song.id) &&
    song.id > 0 &&
    typeof song.title === "string" &&
    !!song.title.trim() &&
    typeof song.artist === "string" &&
    !!song.artist.trim()
  );
}
async function albumSongs(album: AlbumContext, current: number, call: Call) {
  try {
    const tracks = await call<Song[] | null>("tracks", album.id);
    // Missing permission or a failed lookup must also stop old cached lists
    // from starting a fresh set of requests for other songs.
    if (!tracks?.length) return;
    if (Array.isArray(tracks) && tracks.every(usable)) {
      const entries = new Map(tracks.map((song) => [song.id, song]));
      if (!entries.has(current)) return;
      // A server returning only the first page must not orphan saved tracks.
      if (album.tracks?.some((song) => !entries.has(song.id)))
        return album.tracks;
      return [...entries.values()];
    }
  } catch {
    // A previous list stays available for local matching only.
  }
}

async function queuedSongs(
  cache: ContextCache,
  tracks: Song[],
  current: number,
) {
  const gaps: SongContext[] = [],
    known: SongContext[] = [];
  for (const song of tracks) {
    if (!cache.active()) return [];
    if (song.id === current) continue;
    const row = (await cache.song(song.id)) ?? { song };
    (row.notes && row.summary ? known : gaps).push(row);
  }
  return [...gaps, ...known];
}

async function fillAlbum(
  cache: ContextCache,
  tracks: Song[],
  current: number,
  albumId: number,
  call: Call,
) {
  const background: Call = window.LinerAndroid
    ? (action, id) => call("prefetch_" + action, id)
    : call;
  for (const row of await queuedSongs(cache, tracks, current)) {
    // Switches cancel the rest of the queue, not the new foreground lookup.
    await new Promise((resolve) => window.setTimeout(resolve, 500));
    if (!cache.active() || !navigator.onLine) return;
    const result = await loadSong(cache, { ...row, albumId }, background);
    if (result.stop) return;
  }
}

export async function refreshContext(
  track: Track | undefined,
  cache: ContextCache,
  saved: SongContext,
  publish: Publish,
  call: Call = desktop,
  finished?: Publish,
) {
  const { row, stop } = await loadSong(cache, saved, call, publish, finished);
  if (!cache.active() || stop) return;
  const source = identity(track, row);
  if (!matchesName(source.album, row.summary?.albumName)) return;
  const id = row.summary?.albumId ?? row.albumId;
  if (!id) return;
  const previous = await cache.album(source);
  if (!cache.active()) return;
  const album = await albumDetails(source, id, previous, call);
  if (!album || !cache.active()) return;
  if (album.details) publish({ ...row, album: album.details });
  await cache.putAlbum(source, album);
  if (!cache.active() || !source.album) return;
  await updateTracks(source, cache, album, row.song.id, call);
}

async function updateTracks(
  track: AlbumIdentity,
  cache: ContextCache,
  album: AlbumContext,
  current: number,
  call: Call,
) {
  const tracks = await albumSongs(album, current, call);
  if (!cache.active() || !tracks) return;
  await cache.putAlbum(track, { ...album, tracks });
  await fillAlbum(cache, tracks, current, album.id, call);
}

// A damaged cache entry must not break every launch of the reader. Keep
// valid notes and lyrics even when another part of the saved page is missing.
function savedDetails(details?: Details) {
  if (!details || typeof details !== "object" || Array.isArray(details)) return;
  return Object.fromEntries(
    Object.entries(details).filter(([field, value]) =>
      field === "albumId" || field === "duration"
        ? typeof value === "number" && Number.isSafeInteger(value) && value > 0
        : typeof value === "string",
    ),
  );
}

export async function cachedContext(
  track: Track | undefined,
  cache: ContextCache,
  song: Song,
): Promise<SongContext> {
  const saved = await cache.song(song.id);
  if (saved?.song?.id !== song.id) return { song };
  const row: SongContext = {
    song,
    summary: savedDetails(saved.summary),
    notes: Array.isArray(saved.notes)
      ? saved.notes.filter(validNote)
      : undefined,
    albumId: Number.isSafeInteger(saved.albumId) ? saved.albumId : undefined,
  };
  const album = await cache.album(identity(track, row));
  const id = row.summary?.albumId ?? row.albumId;
  if (id && album?.id === id) row.album = savedDetails(album.details);
  return row;
}
