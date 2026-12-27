import { useEffect, useState } from "react";
import { call } from "./readerBridge.ts";
import { cachedContext, refreshContext } from "./albumContext.ts";
import { contextCache, type SongContext } from "./contextCache.ts";
import { autoMatch, normalize, type Song, type Track } from "./timing.ts";

function rememberMatch(track: Track, row: SongContext) {
  const album = row.summary?.albumName;
  return (
    row.notes &&
    row.summary &&
    autoMatch(track, [row.song]) &&
    (!track.album || !album || normalize(track.album) === normalize(album))
  );
}

// Record the open page, not the last background download. Opening a saved
// song offline can change the bookmark without writing new lyrics or notes.
export function useReaderBookmark(
  { song, notes, summary }: SongContext,
  hasLyrics: boolean,
  savedOnly: boolean,
) {
  const hasCopy = !!(notes || summary || hasLyrics);
  useEffect(() => {
    if (!window.LinerAndroid || !hasCopy || savedOnly) return;
    const controller = new AbortController();
    void contextCache(controller.signal).rememberReader(song.id);
    return () => controller.abort();
  }, [song.id, hasCopy, savedOnly]);
}

// The page stays mounted when a manual selection starts playing. Keep its file,
// open notes and active requests rather than loading the same song twice.
export function useReaderContext(
  song: Song,
  live: Track | undefined,
  active: boolean,
  restored: boolean,
) {
  // Player media IDs can include URLs. A remembered match needs only the
  // public recording details, never a package, session ID or page address.
  const [track] = useState(() => live && { ...live, id: "" });
  const [row, setRow] = useState<SongContext>({ song });
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const savedOnly = restored && !live && attempt === 0;
  const [ready, setReady] = useState(false);
  const [albumPending, setAlbumPending] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    const cache = contextCache(controller.signal);
    if (!active) return;
    if (attempt) setError("");
    setAlbumPending(true);
    // Song details improve matching, but Genius must not block LRCLIB.
    const timer = window.setTimeout(() => setReady(true), 800);
    function publish(next: SongContext, status?: string) {
      if (!cache.active()) return;
      setRow(next);
      if (next.notes) setBusy(false);
      if (status && status !== "No annotations yet.") setError(status);
    }
    function finished(next: SongContext, status?: string) {
      publish(next, status);
      if (cache.active()) {
        setBusy(false);
        setReady(true);
        if (track && rememberMatch(track, next))
          void cache.remember(track, song);
      }
    }
    async function start() {
      const saved = await cachedContext(track, cache, song);
      if (!cache.active()) return;
      setError("");
      publish(saved);
      setBusy(!saved.notes);
      if (track?.album && track.duration) setReady(true);
      if (savedOnly || !navigator.onLine) {
        setBusy(false);
        setReady(true);
        if (!savedOnly && !saved.notes)
          setError("No saved notes for this song. You are offline.");
        return;
      }
      const request: typeof call = async (action, value) => {
        try {
          return await call(action, value);
        } finally {
          if (action === "song" && cache.active()) setReady(true);
          if (action === "album" && cache.active()) setAlbumPending(false);
        }
      };
      await refreshContext(track, cache, saved, publish, request, finished);
    }
    void start()
      .catch((reason) => {
        if (!cache.active()) return;
        setError(String(reason));
        setBusy(false);
      })
      .finally(() => {
        if (cache.active()) setAlbumPending(false);
      });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [song, track, attempt, active, savedOnly]);
  return {
    context: row,
    savedOnly,
    busy,
    error,
    ready,
    albumPending,
    retry: () => retry((n) => n + 1),
  };
}
