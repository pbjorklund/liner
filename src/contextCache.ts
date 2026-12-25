import {
  autoMatch,
  normalize,
  type Note,
  type Song,
  type Track,
} from "./timing.ts";

export type Details = {
  description?: string;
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
export type AlbumContext = { id: number; details?: Details; tracks?: Song[] };
const table = "items";
const limit = 768;
let epoch = 0;

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("liner-genius-context", 1);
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
  epoch++;
  await transact("readwrite", (store) => store.clear());
}

function albumKey(track: Track) {
  const artist = normalize(track.albumArtist || track.artist.split(", ")[0]);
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
  const initial = epoch;
  const active = () => !signal.aborted && initial === epoch;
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
  async function album(track: Track) {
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
    remember: (track: Track, item: Song) => save(recordingKey(track), item),
    putSong: (row: SongContext) => {
      const { song, notes, summary, albumId } = row;
      return save("song:" + song.id, { song, notes, summary, albumId });
    },
    putAlbum: (track: Track, row: AlbumContext) => {
      const key = albumKey(track);
      if (key) return save(key, row);
    },
  };
}
export type ContextCache = ReturnType<typeof contextCache>;
