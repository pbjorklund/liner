import assert from "node:assert/strict";

export function desktopContext() {
  const songs = ["Gate", "Platform", "Exit"].map((title, i) => ({
    id: i + 1,
    artist: "North Loop",
    title,
    url: "https://genius.com/songs/" + (i + 1),
  }));
  const markers = Array.from({ length: 25 }, (_, n) => "Marker " + n);
  window.rows = (id, change = false) =>
    markers.map((fragment, i) => ({
      id: id * 100 + i,
      fragment,
      body:
        "Comment " +
        id +
        "/" +
        i +
        (change && i < 6 ? " Edited.".repeat(32) : ""),
    }));
  window.requests = [];
  Object.defineProperty(navigator, "onLine", {
    get: () => !sessionStorage.offline,
  });
  function details(overview) {
    if (sessionStorage.hold === "song")
      return new Promise((resolve) => (window.releaseSong = resolve));
    return {
      albumId: 8,
      albumName: "Night Service",
      description:
        sessionStorage.hold === "notes" ? null : "Summary " + overview,
    };
  }
  function genius(args) {
    if (args.query) return songs;
    if (args.album)
      return { description: "Fictional sleeve notes", name: "Night Service" };
    if (args.overview) return details(args.overview);
    if (sessionStorage.hold === "notes")
      return new Promise((resolve) => (window.releaseNotes = resolve));
    return window.rows(args.song);
  }
  const syncedLyrics = markers
    .map((m, i) => "[00:" + String(i).padStart(2, "0") + "]" + m)
    .join("\n");
  window.__TAURI_INTERNALS__ = {
    invoke: async (cmd, args) => {
      if (cmd === "has_token") return true;
      if (cmd === "sign_in_ready") return false;
      window.requests.push([cmd, args]);
      if (!navigator.onLine) throw Error("Offline");
      switch (cmd) {
        case "genius_album_tracks":
          return sessionStorage.noTrackList ? null : songs;
        case "lrclib":
          return { id: 12, syncedLyrics };
        case "genius":
          return genius(args);
        default:
          throw Error(cmd);
      }
    },
  };
}

export async function saved(page, id) {
  const deadline = Date.now() + 6500;
  do {
    const ready = await page.evaluate(async (id) => {
      const db = await new Promise((ok, fail) => {
        const request = indexedDB.open("liner-genius-context");
        request.onupgradeneeded = () => request.transaction.abort();
        request.onsuccess = () => ok(request.result);
        request.onerror = () =>
          request.error.name === "AbortError" ? ok(null) : fail(request.error);
      });
      if (!db) return false;
      try {
        if (!db.objectStoreNames.contains("items")) return false;
        return await new Promise((resolve) => {
          const store = db.transaction("items").objectStore("items");
          const r = id ? store.get("song:" + id) : store.count();
          r.onsuccess = () =>
            resolve(
              id
                ? !!(r.result?.data.notes?.length && r.result.data.summary)
                : r.result === 0,
            );
        });
      } finally {
        db.close();
      }
    }, id);
    if (ready) return;
    await page.evaluate(() => new Promise(requestAnimationFrame));
  } while (Date.now() < deadline);
  assert.fail(
    id ? "Missing cached song " + id : "Notes still stored after disconnect",
  );
}
