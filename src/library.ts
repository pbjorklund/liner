import { catalog } from "./catalog.ts";
import { normalize, parseLrc, songRank, type Track } from "./timing.ts";
type Entry = {
  name: string;
  source: string;
  artist: string;
  title: string;
  album: string;
  length: number;
  end: number;
};
function metadata(source: string) {
  const tag = (key: string) =>
    source
      .match(
        new RegExp(
          "\\[" + key + ":((?:[^\\[\\]\\r\\n]|\\[[^\\]\\r\\n]*\\])+)\\]",
          "i",
        ),
      )?.[1]
      .trim() ?? "";
  return {
    artist: tag("ar"),
    title: tag("ti"),
    album: tag("al"),
    length: tag("length"),
  };
}
export function entry(name: string, source: string): Entry | undefined {
  const lines = parseLrc(source);
  if (!lines.length) return;
  const tags = metadata(source);
  const [minutes, seconds] = tags.length.split(":").map(Number);
  return {
    name,
    source,
    artist: tags.artist,
    title: tags.title,
    album: normalize(tags.album),
    length: (minutes * 60 + seconds) * 1000 || 0,
    end: lines.findLast((line) => line.at !== undefined)?.at ?? 0,
  };
}
function fileRank(track: Track, item: Entry, artists: string[]) {
  const parts = item.name.split("/");
  const file = parts.pop()!.replace(/\.lrc$/i, "");
  const id = track.id.match(/^tidal:\/\/track\/(\d+)$/)?.[1];
  if (id && (file === id || file === "tidal-" + id)) return 100;
  if (
    track.duration &&
    (item.end > track.duration + 2500 ||
      (item.length && Math.abs(item.length - track.duration) > 2500))
  )
    return 0;
  const rank = nameRank(track, item, artists, parts, file);
  if (!rank) return 0;
  return (
    rank * 3 +
    Number(!!item.length) +
    Number(!!item.album && item.album === normalize(track.album))
  );
}

function nameRank(
  track: Track,
  item: Entry,
  artists: string[],
  parts: string[],
  file: string,
) {
  const artist =
    item.artist || parts.find((part) => artists.includes(normalize(part)));
  if (
    item.artist &&
    !songRank(track, { artist: item.artist, title: track.title })
  )
    return 0;
  const tag =
    item.title &&
    songRank(track, { artist: artist || track.artist, title: item.title });
  if (tag === 0) return 0;
  if (artist && tag) return tag;
  let best = 0;
  for (const stem of new Set([file, file.replace(/^\d{1,3}[. -]+/, "")])) {
    if (artist) best = Math.max(best, songRank(track, { artist, title: stem }));
    for (const split of stem.matchAll(/\s[-–—]\s+/gu)) {
      best = Math.max(
        best,
        songRank(track, {
          artist: stem.slice(0, split.index),
          title: stem.slice(split.index + split[0].length),
        }),
      );
    }
    // Legacy files without a separator can still match the literal name.
    // Never feed punctuation-stripped metadata back into the credit parser.
    for (const name of artists) {
      if (normalize(stem) === name + " " + normalize(track.title))
        best = Math.max(
          best,
          songRank(track, { artist: name, title: track.title }),
        );
    }
  }
  return tag ? Math.min(best, tag) : best;
}

export function resolve(track: Track, entries: Entry[]) {
  const artists = [
    normalize(track.artist),
    normalize(catalog(track).artist),
  ].filter(Boolean);
  let top = 0,
    selected: Entry | undefined;
  for (const item of entries) {
    const score = fileRank(track, item, artists);
    if (score === top) selected = undefined;
    if (score <= top) continue;
    top = score;
    selected = item;
  }
  return selected;
}
function db() {
  return new Promise<IDBDatabase>((ok, fail) => {
    const request = indexedDB.open("liner-synced-files", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("files", { keyPath: "name" });
    request.onsuccess = () => ok(request.result);
    request.onerror = () => fail(request.error);
  });
}
export async function collection(replace?: Entry[]) {
  const database = await db();
  try {
    return await new Promise<Entry[]>((ok, fail) => {
      const tx = database.transaction(
        "files",
        replace ? "readwrite" : "readonly",
      );
      const store = tx.objectStore("files");
      if (replace) {
        store.clear();
        for (const item of replace) store.put(item);
      }
      const all = store.getAll();
      // Restore raw labels for old imports without reparsing every timestamp.
      tx.oncomplete = () =>
        ok(
          all.result.map((item) => {
            const { artist, title } = metadata(item.source);
            return { ...item, artist, title };
          }),
        );
      tx.onabort = () => fail(tx.error);
    });
  } finally {
    database.close();
  }
}
export async function importFiles(files: File[]) {
  const entries: Entry[] = [];
  let total = 0;
  for (const file of files) {
    if (!/\.lrc$/i.test(file.name) || file.size > 500000) continue;
    total += file.size;
    if (total > 50_000_000)
      throw Error("Choose a smaller library (50 MB of LRC files maximum).");
    const result = entry(
      file.webkitRelativePath || file.name,
      await file.text(),
    );
    if (result) entries.push(result);
  }
  if (!entries.length)
    throw Error(
      "No timed .lrc files found. Your previous library is unchanged.",
    );
  return collection(entries);
}
