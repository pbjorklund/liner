import { artistName } from "./catalog.ts";
import { contextEpoch } from "./cacheEvents.ts";
import {
  autoMatch,
  normalize,
  type Note,
  type Song,
  type Track,
} from "./timing.ts";

export type Details = {
  description?: string;
  duration?: number;
  cover?: string;
  albumId?: number;
  albumName?: string;
  albumArtist?: string;
  date?: string;
  artist?: string;
  name?: string;
};
export type SongContext = {
  song: Song;
  notes?: Note[];
  summary?: Details;
  album?: Details;
  albumId?: number;
};
export type AlbumIdentity = Pick<Track, "album" | "artist" | "albumArtist">;
export type AlbumContext = { id: number; details?: Details; tracks?: Song[] };
const table = "items";
const limit = 768;

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    // Keep the v1 store readable by earlier desktop builds after a downgrade.
    const request = indexedDB.open("liner-genius-context");
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(table);
      store.createIndex("saved", "saved");
    };
    request.onsuccess = () => resolve(request.result);
    request.onblocked = () => reject(Error("Context storage busy"));
    request.onerror = () => reject(request.error);
  });
}

// Keep this independent of the listener's files, playback offsets and LRC cache.
async function transact<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(table, mode);
      const request = run(tx.objectStore(table));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function forgetContext() {
  await transact("readwrite", (store) => store.clear());
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("liner:") && key.endsWith(":match"))
      localStorage.removeItem(key);
  }
}

// Scan just the song records on offline searches. Keep only the cards in
// memory, not a second copy of every annotation in the device cache.
export async function savedSongs(query: string) {
  const terms = normalize(query).split(" ").filter(Boolean);
  if (!terms.length) return [];
  const results: Song[] = [];
  await transact("readonly", (store) => {
    const cursor = store.openCursor(
      IDBKeyRange.bound("song:", "song;", false, true),
    );
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (!entry) return;
      const song = entry.value?.data?.song;
      if (
        !Number.isSafeInteger(song?.id) ||
        typeof song?.artist !== "string" ||
        typeof song.title !== "string"
      ) {
        entry.continue();
        return;
      }
      const { id, artist, title } = song;
      const name = normalize(artist + " " + title);
      if (terms.every((term) => name.includes(term)))
        results.push({
          id,
          artist,
          title,
          url: "https://genius.com/songs/" + id,
        });
      entry.continue();
    };
    return cursor;
  });
  return results;
}

// Older Android builds have no bookmark. Skip background album downloads
// when looking for the most recent song the listener opened.
async function latestOpenedSong() {
  let id: number | undefined;
  await transact("readonly", (store) => {
    const cursor = store.index("saved").openCursor(null, "prev");
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      const data = row.value?.data;
      const candidate = data?.song?.id;
      if (
        Number.isSafeInteger(candidate) &&
        row.primaryKey === `song:${candidate}` &&
        !data.albumId
      )
        id = candidate;
      else row.continue();
    };
    return cursor;
  });
  return id;
}

function albumKey(track: AlbumIdentity) {
  const artist = normalize(
    track.albumArtist || artistName(track.artist).primary,
  );
  return track.album && artist
    ? JSON.stringify(["album", artist, normalize(track.album)])
    : undefined;
}
function recordingKey(track: Track) {
  return JSON.stringify([
    "recording",
    track.id,
    normalize(track.artist),
    normalize(track.title),
    normalize(track.album),
  ]);
}

export function contextCache(signal: AbortSignal) {
  const initial = contextEpoch();
  const active = () => !signal.aborted && initial === contextEpoch();
  async function get<T>(key: string) {
    try {
      const item = await transact("readonly", (store) => store.get(key));
      return active() ? (item?.data as T | undefined) : undefined;
    } catch {
      return undefined;
    }
  }
  async function save(key: string, data: unknown) {
    if (!active()) return;
    try {
      await transact("readwrite", (store) => {
        if (!active()) return store.get(key);
        const write = store.put({ data, saved: Date.now() }, key);
        const count = store.count();
        count.onsuccess = () => {
          if (count.result <= limit) return;
          const oldest = store.index("saved").openKeyCursor();
          oldest.onsuccess = () => {
            if (oldest.result) store.delete(oldest.result.primaryKey);
          };
        };
        return write;
      });
    } catch {
      /* The reader can still use the network when device storage is full. */
    }
  }
  const song = (id: number) => get<SongContext>("song:" + id);
  async function album(track: AlbumIdentity) {
    const key = albumKey(track);
    return key ? get<AlbumContext>(key) : undefined;
  }
  async function find(track: Track, saved: string | null) {
    if (saved) return (await song(Number(saved)))?.song;
    const direct = await get<Song>(recordingKey(track));
    if (direct) return direct;
    const list = await album(track);
    return list?.tracks && autoMatch(track, list.tracks);
  }
  return {
    active,
    find,
    song,
    album,
    // Keep one ID in the same store as the notes so clearing or changing
    // accounts removes it too. Never retain a query or a player's session ID.
    rememberReader: (id: number) => save("reader", id),
    lastReaderId: async () =>
      (await get<number>("reader")) ?? latestOpenedSong(),
    remember: (track: Track, item: Song) => save(recordingKey(track), item),
    putSong: (row: SongContext) => {
      const { song, notes, summary, albumId } = row;
      return save("song:" + song.id, { song, notes, summary, albumId });
    },
    putAlbum: (track: AlbumIdentity, row: AlbumContext) => {
      const key = albumKey(track);
      if (key) return save(key, row);
    },
  };
}
export type ContextCache = ReturnType<typeof contextCache>;
