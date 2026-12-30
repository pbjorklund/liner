import { normalize, parseLrc, withoutStudio, type Track } from "./timing.ts";
type Entry = {
  name: string;
  source: string;
  artist: string;
  title: string;
  album: string;
  length: number;
  end: number;
};
export function entry(name: string, source: string): Entry | undefined {
  const lines = parseLrc(source);
  if (!lines.length) return;
  const tag = (key: string) =>
    source.match(new RegExp("\\[" + key + ":([^\\]]+)\\]", "i"))?.[1].trim() ??
    "";
  const [minutes, seconds] = tag("length").split(":").map(Number);
  return {
    name,
    source,
    artist: normalize(tag("ar")),
    title: normalize(tag("ti")),
    album: normalize(tag("al")),
    length: (minutes * 60 + seconds) * 1000 || 0,
    end: lines.findLast((line) => line.at !== undefined)?.at ?? 0,
  };
}
function conflicts(
  item: Entry,
  duration: number,
  title: string,
  artists: string[],
) {
  if (item.artist && !artists.includes(item.artist)) return true;
  if (item.title && item.title !== title) return true;
  if (!duration) return false;
  return (
    item.end > duration + 2500 ||
    (item.length > 0 && Math.abs(item.length - duration) > 2500)
  );
}
function rank(track: Track, entries: Entry[], title: string) {
  const artists = [
    normalize(track.artist),
    normalize(track.artist.split(", ")[0]),
  ].filter(Boolean);
  const id = track.id.match(/^tidal:\/\/track\/(\d+)$/)?.[1];
  return entries
    .map((item) => {
      const parts = item.name.split("/");
      const file = parts.pop()!.replace(/\.lrc$/i, "");
      if (id && (file === id || file === "tidal-" + id))
        return { item, score: 10 };
      if (conflicts(item, track.duration, title, artists)) return;
      const stem = normalize(file.replace(/^\d{1,3}[. -]+/, ""));
      const byName = artists.some(
        (a) => normalize(file) === a + " " + title || stem === a + " " + title,
      );
      const byFolder = parts.some((part) => artists.includes(normalize(part)));
      if (
        !byName &&
        !(
          (item.artist || byFolder) &&
          (item.title === title || stem === title || normalize(file) === title)
        )
      )
        return;
      return {
        item,
        score:
          1 +
          Number(item.album !== "" && item.album === normalize(track.album)) +
          Number(!!item.length),
      };
    })
    .filter((row) => !!row)
    .sort((a, b) => b.score - a.score);
}
export function resolve(track: Track, entries: Entry[]) {
  const exact = rank(track, entries, normalize(track.title));
  const base = withoutStudio(track.title);
  // An ambiguous exact result must not fall through to a different file.
  const ranked =
    exact.length || base === track.title
      ? exact
      : rank(track, entries, normalize(base));
  return ranked[0]?.score === ranked[1]?.score ? undefined : ranked[0]?.item;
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
      tx.oncomplete = () => ok(all.result);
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
