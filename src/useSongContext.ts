import { useEffect, useState } from "react";
import { cachedContext, refreshContext, searchGenius } from "./albumContext.ts";
import { contextCache, type SongContext } from "./contextCache.ts";
import { searchSong } from "./songSearch.ts";
import type { Note, Song, Track } from "./timing.ts";

const empty: Note[] = [];
export function useSongContext(
  track: Track,
  key: string,
  revision: number | null,
) {
  const [hits, setHits] = useState<Song[]>([]);
  const [chosen, setChosen] = useState<Song>();
  const [choose, setChoose] = useState(false);
  const [context, setContext] = useState<SongContext>();
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const cache = contextCache(controller.signal);
    let timer: number;
    setContext(undefined);
    setChoose(false);
    setMessage("");
    // A browser can publish a document title without any song metadata.
    if (revision === null || !track.artist) {
      setChosen(undefined);
      setHits([]);
      return;
    }
    if (!chosen) setHits([]);
    const remembered = localStorage.getItem(key + ":match");
    function publish(row: SongContext, status?: string) {
      if (!cache.active()) return;
      setContext(row);
      if (status !== undefined) setMessage(status);
      else if (row.notes?.length) setMessage("");
    }
    async function find(known?: Song) {
      const { found, match } = await searchSong(
        track,
        remembered,
        searchGenius,
        cache.active,
      );
      if (!cache.active()) return;
      if (known) {
        setHits(
          found.some((h) => h.id === known.id) ? found : [known, ...found],
        );
        return known;
      }
      setHits(found);
      setChoose(!match);
      setMessage(found.length ? "" : "No Genius match.");
      return match;
    }
    async function resolveSong() {
      const song = await find();
      if (song && cache.active()) return cachedContext(track, cache, song);
    }
    async function refresh(saved?: SongContext) {
      if (!cache.active()) return;
      const row = saved ?? (await resolveSong());
      if (!row || !cache.active()) return;
      const { song } = row;
      if (!row.notes) publish(row, "Loading annotations…");
      void cache.remember(track, song);
      const updating = refreshContext(track, cache, row, publish);
      if (saved && !chosen)
        void find(song).catch(() => {
          /* Cached match remains selectable. */
        });
      await updating;
    }
    function showSaved(saved?: SongContext) {
      if (!saved) return setMessage("Finding song…");
      if (!chosen) setHits([saved.song]);
      publish(saved);
    }
    async function start() {
      const song = chosen ?? (await cache.find(track, remembered));
      const saved = song && (await cachedContext(track, cache, song));
      if (!cache.active()) return;
      showSaved(saved);
      if (!navigator.onLine) {
        if (!saved?.notes)
          setMessage("No saved notes for this song. You are offline.");
        return;
      }
      timer = window.setTimeout(
        () =>
          void refresh(saved).catch((e) => {
            if (cache.active() && !saved?.notes) setMessage(String(e));
          }),
        saved ? 0 : 800,
      );
    }
    void start().catch((e) => {
      if (cache.active()) setMessage(String(e));
    });
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    key,
    track.artist,
    track.title,
    track.album,
    track.albumArtist,
    revision,
    retry,
    chosen,
  ]);
  function select(song: Song) {
    localStorage.setItem(key + ":match", String(song.id));
    setChoose(false);
    setChosen(song);
  }
  return {
    hits,
    choose,
    setChoose,
    context,
    song: context?.song,
    notes: context?.notes ?? empty,
    message,
    select,
    retry: () => setRetry((n) => n + 1),
  };
}
