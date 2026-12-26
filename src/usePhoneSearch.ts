import { useLayoutEffect, useRef, useState } from "react";
import { cachedSongs } from "./lyricsCache.ts";
import { songQuery } from "./songSearch.ts";
import { autoMatch, normalize, type Song } from "./timing.ts";
import type { Call, Playback, Playing } from "./useAndroidPlayback.ts";

type Page = {
  hits: Song[];
  song?: Song;
  key?: string;
  error?: string;
  busy?: boolean;
};
const empty: Page = { hits: [] };

async function results(call: Call, query: string): Promise<Page> {
  try {
    const hits = await call<Song[]>("search", query);
    return {
      hits,
      error: hits.length
        ? undefined
        : "No matches. Try the title and primary artist.",
    };
  } catch (e) {
    const hits = await cachedSongs(query).catch(() => []);
    return {
      hits,
      error: hits.length
        ? "Genius unavailable. Showing saved lyrics."
        : String(e),
    };
  }
}

async function matchPlaying(call: Call, track: Playing): Promise<Page> {
  if (!normalize(track.artist) || !normalize(track.title))
    return {
      hits: [],
      error: "The player didn't provide a title and artist. Search by hand.",
    };
  const { hits, error } = await results(call, songQuery(track));
  const song = autoMatch(track, hits);
  if (song) return { song, hits };
  return {
    hits,
    error: error ?? "Choose the recording that matches your player.",
  };
}

// Playback can begin while the listener is already reading this song.
// Keep that page mounted, including any local file and expanded notes.
function alreadyReading(page: Page, track?: Playing) {
  if (page.key || !page.song || !track?.started) return false;
  return Boolean(autoMatch(track, [page.song]));
}

export function usePhoneSearch(
  call: Call,
  playback: Playback,
  revision: number | null,
  suspended: boolean,
) {
  const [page, setPage] = useState<Page>(empty);
  const [query, setQuery] = useState("");
  const [requested, requestTrack] = useState<{ key: string }>();
  const generation = useRef(0);
  // Remember a completed lookup or a deliberate return to search only for
  // this track. A position update, pause or resume isn't a new selection.
  const handled = useRef<string | undefined>(undefined);
  const { track, ready } = playback;
  const key = track?.key;
  const shouldOpen = track?.started || (requested && requested.key === key);
  const reading = alreadyReading(page, track);

  useLayoutEffect(() => {
    if (requested && requested.key !== key) requestTrack(undefined);
    if (!ready || revision === null) return;
    if (!track || !shouldOpen) {
      handled.current = undefined;
      setPage((old) => (old.key ? empty : old));
      return;
    }
    if (reading) handled.current = track.key;
    if (suspended || handled.current === track.key) return;
    handled.current = undefined;
    const request = ++generation.current;
    setPage({ key: track.key, hits: [], busy: true });
    window.scrollTo(0, 0);
    // Let a skip settle before sending the song to Genius.
    const timer = window.setTimeout(async () => {
      if (request !== generation.current || document.hidden) return;
      const next = await matchPlaying(call, track);
      if (request !== generation.current || document.hidden) return;
      handled.current = track.key;
      setPage({ ...next, key: track.key });
    }, 600);
    return () => {
      clearTimeout(timer);
      if (request === generation.current) generation.current++;
    };
  }, [call, key, shouldOpen, ready, revision, suspended, requested, reading]);

  function reset() {
    generation.current++;
    handled.current = undefined;
    requestTrack(undefined);
    setPage(empty);
    setQuery("");
  }
  function browse() {
    generation.current++;
    handled.current = shouldOpen ? key : undefined;
    setPage((old) => ({ hits: old.hits, key: old.key }));
  }
  async function submit() {
    if (!query.trim()) return;
    handled.current = shouldOpen ? key : undefined;
    const request = ++generation.current;
    setPage({ hits: [], busy: true });
    const next = await results(call, query.trim());
    if (request === generation.current) setPage(next);
  }
  function select(song: Song) {
    generation.current++;
    handled.current = shouldOpen ? key : undefined;
    const matches = shouldOpen && track && autoMatch(track, [song]);
    setPage({
      hits: page.hits,
      song,
      key: page.key ?? (matches ? key : undefined),
    });
    window.scrollTo(0, 0);
  }
  function follow() {
    handled.current = undefined;
    if (track) requestTrack({ key: track.key });
  }
  const current = page.key && page.key !== key ? empty : page;
  return {
    ...current,
    live: current.key || reading ? track : undefined,
    query,
    edit: (text: string) => {
      browse();
      setQuery(text);
    },
    submit,
    select,
    browse,
    follow,
    reset,
  };
}
