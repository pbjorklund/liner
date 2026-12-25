import { normalize, parseLrc, type Song } from "./timing.ts";

// Only the provider's recording ID and HTTP validators travel back to LRCLIB.
export type Revision = { id?: number; etag?: string; modified?: string };
export type LookupResult = Revision & {
  syncedLyrics?: string;
  unchanged?: boolean;
};
export type CachedLyrics = {
  key: string;
  source: string;
  revision: Revision;
  saved: number;
};
const limit = 128;
const table = "recordings";

function validLrc(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 500000 ||
    value.includes("\0")
  )
    return false;
  return parseLrc(value).some(
    (line) => Number.isFinite(line.at) && !!line.text,
  );
}

function openCache() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("liner-lrclib", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(table, { keyPath: "key" });
      store.createIndex("saved", "saved");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error("Lyrics cache is busy."));
  });
}

export async function readCached(
  key: string,
): Promise<CachedLyrics | undefined> {
  const db = await openCache();
  try {
    const row = await new Promise<CachedLyrics | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(table);
        const read = tx.objectStore(table).get(key);
        tx.oncomplete = () => resolve(read.result);
        tx.onabort = () => reject(tx.error);
      },
    );
    if (
      row?.key === key &&
      validLrc(row.source) &&
      row.revision &&
      Number.isFinite(row.saved)
    )
      return row;
  } finally {
    db.close();
  }
}

function savedSong(key: IDBValidKey): Song | undefined {
  if (typeof key !== "string") return;
  try {
    const [kind, id, artist, title] = JSON.parse(key);
    if (
      kind === "genius" &&
      Number.isSafeInteger(id) &&
      typeof artist === "string" &&
      typeof title === "string"
    )
      return { id, title, artist, url: "https://genius.com/songs/" + id };
  } catch {
    // Ignore damaged keys. They are not a reason to block other recordings.
  }
}

// A fresh app launch offline should still let the listener find cached songs.
export async function cachedSongs(query: string) {
  const terms = normalize(query).split(" ").filter(Boolean);
  if (!terms.length) return [];
  const db = await openCache();
  try {
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction(table);
      const read = tx.objectStore(table).index("saved").getAllKeys();
      tx.oncomplete = () => resolve(read.result);
      tx.onabort = () => reject(tx.error);
    });
    return keys
      .reverse()
      .map(savedSong)
      .filter((song): song is Song => {
        if (!song) return false;
        const name = normalize(song.artist + " " + song.title);
        return terms.every((term) => name.includes(term));
      });
  } finally {
    db.close();
  }
}

export async function writeCached(row: CachedLyrics) {
  const db = await openCache();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(table, "readwrite");
      const store = tx.objectStore(table);
      const read = store.get(row.key);
      read.onsuccess = () => {
        // A newer refresh in another window must win a late network response.
        if (read.result?.saved > row.saved) return;
        store.put(row);
        const keys = store.index("saved").getAllKeys();
        keys.onsuccess = () => {
          for (const key of keys.result.slice(0, -limit)) store.delete(key);
        };
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function outdated(previous: Revision, result: Revision) {
  if (previous.id && result.id !== previous.id) return true;
  return (
    previous.modified &&
    result.modified &&
    Date.parse(result.modified) < Date.parse(previous.modified)
  );
}

export function revised(
  key: string,
  cached: CachedLyrics | undefined,
  result: LookupResult | null,
  started: number,
) {
  if (!result || result.unchanged) return cached;
  if (!validLrc(result.syncedLyrics))
    throw Error("No readable timed lyrics for this track.");
  const { id, etag, modified } = result;
  if (cached && outdated(cached.revision, result)) return cached;
  if (
    cached &&
    cached.source === result.syncedLyrics &&
    cached.revision.etag === etag &&
    cached.revision.modified === modified &&
    cached.revision.id === id
  )
    return cached;
  return {
    key,
    source: result.syncedLyrics,
    revision: { id, etag, modified },
    saved: started,
  };
}
