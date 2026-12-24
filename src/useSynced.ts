import { invoke } from "@tauri-apps/api/core";
import { entry } from "./library.ts";
import { useEffect, useState } from "react";
import type { Track } from "./timing.ts";

type Fetched = NonNullable<ReturnType<typeof entry>>;
const cache = new Map<string, Fetched | "miss">();
export function useSynced(track: Track, local: Fetched | undefined) {
  const [remote, setRemote] = useState<Fetched>(),
    [state, setState] = useState<"off" | "loading" | "ok" | "miss" | "error">(
      "off",
    ),
    [message, setMessage] = useState(""),
    [attempt, retry] = useState(0);
  const id = track.id || track.artist + track.title;
  useEffect(() => {
    let live = true;
    setRemote(undefined);
    setState("loading");
    setMessage("");
    const cached = cache.get(id);
    const run = async () => {
      try {
        let result: { syncedLyrics: string } | null = null;
        if (cached && cached !== "miss") {
          result = { syncedLyrics: cached.source };
        } else if (cached !== "miss") {
          result = await invoke<{ syncedLyrics: string } | null>("lrclib", {
            track: {
              title: track.title,
              artist: track.artist,
              album: track.album,
              duration: track.duration,
            },
          });
        }
        if (!live) return;
        if (!result) {
          cache.set(id, "miss");
          setRemote(undefined);
          setState("miss");
        } else {
          const item = entry("lrclib", result.syncedLyrics);
          cache.set(id, item ?? "miss");
          setRemote(item);
          setState(item ? "ok" : "error");
          if (!item)
            setMessage(
              "The lyrics service returned data Liner could not read.",
            );
        }
      } catch (e) {
        if (live) {
          setState("error");
          setMessage(String(e));
        }
      }
    };
    if (cached && cached !== "miss") run();
    else {
      const timer = setTimeout(run, 600);
      return () => {
        live = false;
        clearTimeout(timer);
      };
    }
    return () => {
      live = false;
    };
  }, [id, track.title, track.artist, track.album, track.duration, attempt]);
  return {
    source: local?.source || remote?.source,
    origin: local ? "local" : remote ? "LRCLIB" : undefined,
    state,
    message,
    loaded: state !== "loading",
    retry: () => retry((n) => n + 1),
  };
}
