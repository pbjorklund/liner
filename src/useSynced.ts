import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { Track } from "./timing.ts";
import {
  readCached,
  revised,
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
  useEffect(() => {
    if (mode === "off") return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    function show(row: CachedLyrics) {
      if (!signal.aborted) set({ key, state: "ok", source: row.source });
    }
    async function refresh(saved?: CachedLyrics) {
      const started = Date.now();
      try {
        const result = await lookup(
          { title, artist, album, duration },
          saved?.revision,
        );
        if (signal.aborted) return;
        const row = revised(key, saved, result, started);
        if (!row) return set({ key, state: "miss" });
        if (row === saved) return;
        if (row.source !== saved?.source) show(row);
        await writeCached(row).catch(() => {
          // Storage may be full or disabled. The current copy is still readable.
        });
      } catch (error) {
        if (!signal.aborted && !saved)
          set({ key, state: "error", message: String(error) });
      }
    }
    async function load() {
      const saved = await readCached(key).catch(() => undefined);
      if (signal.aborted) return;
      if (saved) show(saved);
      else set({ key, state: "loading" });
      if (mode === "cache") return;
      // Avoid lookups for transient tracks while the listener is skipping.
      timer = window.setTimeout(() => void refresh(saved), saved ? 0 : 600);
    }
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [key, title, artist, album, duration, mode, lookup, attempt]);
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
  local?: { source: string },
  manual = false,
) {
  const key = JSON.stringify([
    "player",
    track.id,
    track.artist,
    track.title,
    track.album,
    track.duration,
  ]);
  const remote = useTimedLyrics(key, track, local || manual ? "off" : "search");
  return {
    ...remote,
    source: local?.source || remote.source,
    origin: local ? "local" : remote.source ? "LRCLIB" : undefined,
  };
}
