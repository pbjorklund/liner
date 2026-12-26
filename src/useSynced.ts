import { invoke } from "@tauri-apps/api/core";
import { useEffect, useEffectEvent, useState } from "react";
import type { Track } from "./timing.ts";
import { lyricsEpoch } from "./cacheEvents.ts";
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
  message?: string;
};

// The caller chooses whether a cache miss may start an online lookup. A saved
// recording can be shown before metadata or the network is available.
export function useTimedLyrics(
  key: string,
  { title, artist, album, duration }: Recording,
  mode: "off" | "cache" | "search",
  lookup: Lookup = desktop,
) {
  const [view, set] = useState<View>({ key, state: "loading" });
  const [attempt, retry] = useState(0);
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
      if (!signal.aborted) set({ key, state: "ok", source: row.source });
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
      if (row.source !== saved?.source) show(row);
      void writeCached(row, generation).catch(() => {
        // Storage may be full or disabled. The current copy is still readable.
      });
    }
    async function load() {
      const saved = await readCached(key).catch(() => undefined);
      if (!active()) return;
      if (saved) show(saved);
      else set({ key, state: "loading" });
      if (mode === "cache" || (saved && !navigator.onLine)) return;
      if (!navigator.onLine) {
        return set({
          key,
          state: "error",
          message: "No saved lyrics. You are offline.",
        });
      }
      // Avoid lookups for transient tracks while the listener is skipping.
      timer = window.setTimeout(() => void refresh(saved), saved ? 0 : 600);
    }
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [key, mode, lookup, attempt]);
  const current = view.key === key && mode !== "off" ? view : undefined;
  return {
    source: current?.source,
    message: current?.message,
    state: current?.state ?? (mode === "off" ? "off" : "loading"),
    retry: () => retry((n) => n + 1),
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
    track,
    local || skipLookup || !ready || !track.artist ? "off" : "search",
  );
  return {
    ...remote,
    state: !ready && !skipLookup && !local ? "loading" : remote.state,
    source: local?.source || remote.source,
    origin: local ? "local" : remote.source ? "LRCLIB" : undefined,
  };
}
