import { normalize, parseLrc, type Song } from "./timing.ts";
import { lyricsEpoch } from "./cacheEvents.ts";

// Only the provider's recording ID and HTTP validators travel back to LRCLIB.
export type Revision = { id?: number; etag?: string; modified?: string };
export type RecordDetails = {
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
};
export type LookupResult = Revision & {
  recording?: RecordDetails;
  syncedLyrics?: string;
  lyricsfile?: string;
  hasWordSync?: boolean;
  plainLyrics?: string;
  unchanged?: boolean;
};
export type CachedLyrics = {
  key: string;
  source: string;
  plain?: boolean;
  lyricsfile?: string;
  hasWordSync?: boolean;
  revision: Revision;
  checkedPlain?: boolean;
  checkedWords?: boolean;
  saved: number;
};
const limit = 128;
const table = "recordings";

function safeText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !!value &&
    value.length <= 500000 &&
    !value.includes("\0")
  );
}

export function validLrc(value: unknown): value is string {
  if (!safeText(value)) return false;
  return parseLrc(value).some(
    (line) => Number.isFinite(line.at) && !!line.text,
  );
}

function plainText(value: unknown): value is string {
  return safeText(value) && !!value.trim() && !parseLrc(value).length;
}

// Some recordings have timestamps only for the opening section. Use the
// remainder of the same LRCLIB record only when the text agrees line for line.
function withContinuation(synced: string, plain?: string) {
  if (!safeText(plain)) return synced;
  const timed = parseLrc(synced)
    .flatMap(({ text }) => text.split("\n"))
    .filter(Boolean);
  const full = plain
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!timed.length || full.length <= timed.length) return synced;
  if (!timed.every((line, i) => line === full[i])) return synced;
  const tail = full.slice(timed.length).join("\n");
  if (parseLrc(tail).length) return synced;
  const combined = synced.trimEnd() + "\n" + tail;
  return safeText(combined) ? combined : synced;
}

// A revision can correct a line or retime a verse. Don't discard the rest of
// a saved recording for a prefix, a large cut or a loss of most timestamps.
function losesCoverage(previous: string, next: string) {
  if (previous === next) return false;
  const before = parseLrc(previous).filter((line) => line.text);
  const after = parseLrc(next).filter((line) => line.text);
  if (
    after.length < before.length &&
    after.every((line, i) => line.text === before[i].text)
  )
    return true;
  const timed = (rows: typeof before) =>
    rows.filter((line) => line.at !== undefined).length;
  const prev = timed(before),
    nextCount = timed(after);
  if (nextCount < prev && nextCount < after.length) return true;
  return (
    before.length >= 3 &&
    (after.length * 3 < before.length * 2 || nextCount * 3 < prev * 2)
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
      (row.plain ? plainText(row.source) : validLrc(row.source)) &&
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

async function songCards() {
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
      .filter((song) => song !== undefined);
  } finally {
    db.close();
  }
}

// Lyrics may have downloaded even if the request for Genius notes failed.
export async function cachedSong(id: number) {
  return (await songCards()).find((song) => song.id === id);
}

export async function cachedSongs(query: string) {
  const terms = normalize(query).split(" ").filter(Boolean);
  if (!terms.length) return [];
  return (await songCards()).filter((song) => {
    const name = normalize(song.artist + " " + song.title);
    return terms.every((term) => name.includes(term));
  });
}

export async function forgetLyrics() {
  const db = await openCache();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(table, "readwrite");
      tx.objectStore(table).clear();
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function writeCached(row: CachedLyrics, generation: number) {
  const db = await openCache();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(table, "readwrite");
      const store = tx.objectStore(table);
      const read = store.get(row.key);
      read.onsuccess = () => {
        if (generation !== lyricsEpoch()) return;
        // A newer refresh in another window must win a late network response.
        const current: CachedLyrics | undefined = read.result;
        if (
          current &&
          (current.saved > row.saved ||
            (!current.plain &&
              validLrc(current.source) &&
              (row.plain ||
                outdated(current.revision ?? {}, row.revision) ||
                losesCoverage(current.source, row.source))))
        )
          return;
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

// Older builds saved only line timing. Fetch the full record once before
// accepting a 304, or a cache hit can hide word timing indefinitely.
export function validators(row?: CachedLyrics): Revision | undefined {
  if (!row || (row.checkedPlain && row.checkedWords)) return row?.revision;
  return row.revision.id ? { id: row.revision.id } : undefined;
}

function outdated(previous: Revision, result: Revision) {
  if (previous.id && result.id !== previous.id) return true;
  return (
    previous.modified &&
    result.modified &&
    Date.parse(result.modified) < Date.parse(previous.modified)
  );
}

function sameTiming(row: CachedLyrics, result: LookupResult, file?: string) {
  return (
    row.checkedPlain &&
    row.checkedWords &&
    row.lyricsfile === file &&
    row.hasWordSync === result.hasWordSync
  );
}
// Don't let a partial response for the same recording and transcription
// discard fine timing (and thereby change the listener's edit revision).
function partial(
  row: CachedLyrics,
  result: LookupResult,
  source: string,
  file?: string,
) {
  if (losesCoverage(row.source, source)) return true;
  return (
    row.source === source &&
    !!row.revision.id &&
    row.revision.id === result.id &&
    row.lyricsfile &&
    !file &&
    result.hasWordSync !== false
  );
}
function timedFile(result: LookupResult) {
  const value = result.lyricsfile;
  return typeof value === "string" &&
    value.length <= 500000 &&
    new TextEncoder().encode(value).length <= 500000
    ? value
    : undefined;
}
function plainCopy(
  key: string,
  cached: CachedLyrics | undefined,
  result: LookupResult,
  saved: number,
): CachedLyrics | undefined {
  const { id, etag, modified, plainLyrics } = result;
  if (!plainText(plainLyrics))
    throw Error("No readable lyrics for this track.");
  if (cached && (!cached.plain || outdated(cached.revision, result)))
    return cached;
  return {
    key,
    source: plainLyrics.trim(),
    plain: true,
    revision: { id, etag, modified },
    saved,
    checkedWords: true,
    checkedPlain: true,
  };
}

function sameRevision(row: CachedLyrics, result: LookupResult) {
  return (
    row.revision.id === result.id &&
    row.revision.modified === result.modified &&
    row.revision.etag === result.etag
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
    return plainCopy(key, cached, result, started);
  const { id, etag, modified } = result;
  const lyricsfile = timedFile(result);
  if (cached?.plain && cached.revision.id !== result.id) cached = undefined;
  if (cached && outdated(cached.revision, result)) return cached;
  const source = withContinuation(result.syncedLyrics, result.plainLyrics);
  if (cached && partial(cached, result, source, lyricsfile)) return cached;
  if (
    cached &&
    cached.source === source &&
    sameTiming(cached, result, lyricsfile) &&
    sameRevision(cached, result)
  )
    return cached;
  return {
    key,
    source,
    lyricsfile,
    hasWordSync: result.hasWordSync,
    revision: { id, etag, modified },
    checkedPlain: true,
    checkedWords: true,
    saved: started,
  };
}
