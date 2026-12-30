import { invoke } from "@tauri-apps/api/core";
import { useEffect, useEffectEvent, useState } from "react";
import { withoutStudio, type Track } from "./timing.ts";
import { lyricsEpoch, onCacheChange } from "./cacheEvents.ts";
import {
  readCached,
  revised,
  validators,
  writeCached,
  type CachedLyrics,
  type LookupResult,
  type Revision,
} from "./lyricsCache.ts";

export type Recording = Pick<Track, "title" | "artist" | "album" | "duration">;
export type Lookup = (
  track: Recording,
  revision?: Revision,
) => Promise<LookupResult | null>;
const desktop: Lookup = (track, revision) =>
  invoke("lrclib", { track, revision });

type View = {
  key: string;
  state: "off" | "loading" | "ok" | "miss" | "error";
  source?: string;
  lyricsfile?: string;
  message?: string;
};

// The caller chooses whether a cache miss may start an online lookup. A saved
// recording can be shown before metadata or the network is available.
export function useTimedLyrics(
  key: string,
  { title, artist, album, duration }: Recording,
  mode: "off" | "cache" | "saved" | "search",
  lookup: Lookup = desktop,
) {
  const [view, set] = useState<View>({ key, state: "loading" });
  const [attempt, retry] = useState<{ key: string }>();
  // Use metadata available at dispatch. A late Genius summary must not restart
  // an in-flight lyrics request for the same recording.
  const recording = useEffectEvent(() => ({ title, artist, album, duration }));
  useEffect(() => {
    if (mode === "off") {
      set({ key, state: "off" });
      return;
    }
    const generation = lyricsEpoch();
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    const active = () => !signal.aborted && generation === lyricsEpoch();
    function show(row: CachedLyrics) {
      if (!signal.aborted)
        set({
          key,
          state: "ok",
          source: row.source,
          lyricsfile: row.lyricsfile,
        });
    }
    async function refresh(saved?: CachedLyrics) {
      if (!active()) return;
      const started = Date.now();
      try {
        const result = await lookup(recording(), validators(saved));
        if (!active()) return;
        accept(revised(key, saved, result, started), saved);
      } catch (error) {
        if (active() && !saved)
          set({ key, state: "error", message: String(error) });
      }
    }
    function accept(row?: CachedLyrics, saved?: CachedLyrics) {
      if (!row) return set({ key, state: "miss" });
      if (row === saved) return;
      if (row.source !== saved?.source || row.lyricsfile !== saved?.lyricsfile)
        show(row);
      void writeCached(row, generation).catch(() => {
        // Storage may be full or disabled. The current copy is still readable.
      });
    }
    async function load() {
      const saved = await readCached(key).catch(() => undefined);
      if (!active()) return;
      if (saved) show(saved);
      else if (mode === "saved")
        set({ key, state: "miss", message: "No saved lyrics for this song." });
      else set({ key, state: "loading" });
      if (mode !== "search" || (saved && !navigator.onLine)) return;
      if (!navigator.onLine) {
        return set({
          key,
          state: "error",
          message: "No saved lyrics. You are offline.",
        });
      }
      // Debounce skips, not an explicit retry of this recording.
      const delay = saved || attempt?.key === key ? 0 : 600;
      timer = window.setTimeout(() => void refresh(saved), delay);
    }
    function clear() {
      controller.abort();
      window.clearTimeout(timer);
      set({ key, state: "miss" });
    }
    const unsubscribe = onCacheChange((change) => {
      if (change === "lyrics" || change === "songs") clear();
    });
    void load();
    return () => {
      unsubscribe();
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [key, mode, lookup, attempt]);
  const current = view.key === key && mode !== "off" ? view : undefined;
  return {
    source: current?.source,
    lyricsfile: current?.lyricsfile,
    message: current?.message,
    state: current?.state ?? (mode === "off" ? "off" : "loading"),
    retry: () => retry({ key }),
  };
}

export function useSynced(
  track: Track,
  local: { source: string } | undefined,
  skipLookup: boolean,
  ready: boolean,
) {
  const key = JSON.stringify([
    "player",
    track.id,
    track.artist,
    track.title,
    track.album,
    track.duration,
  ]);
  const remote = useTimedLyrics(
    key,
    { ...track, title: withoutStudio(track.title) },
    local || skipLookup || !ready || !track.artist ? "off" : "search",
  );
  return {
    ...remote,
    state: !ready && !skipLookup && !local ? "loading" : remote.state,
    source: local?.source || remote.source,
    origin: local ? "local" : remote.source ? "LRCLIB" : undefined,
  };
}
