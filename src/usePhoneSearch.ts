import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { onCacheChange } from "./cacheEvents.ts";
import { cachedSong, cachedSongs } from "./lyricsCache.ts";
import { contextCache, savedSongs } from "./contextCache.ts";
import { searchSong } from "./songSearch.ts";
import { autoMatch, normalize, type Song } from "./timing.ts";
import type { Call, Playback, Playing } from "./useAndroidPlayback.ts";

type Page = {
  hits: Song[];
  song?: Song;
  key?: string;
  error?: string;
  busy?: boolean;
  restored?: boolean;
};
const empty: Page = { hits: [] };
const noMatches = "No matches. Try the title and primary artist.";

async function lastSong(signal: AbortSignal) {
  const cache = contextCache(signal);
  const id = await cache.lastReaderId();
  if (!id || !Number.isSafeInteger(id) || id < 1 || !cache.active()) return;
  const row = await cache.song(id);
  const song = row?.song ?? (await cachedSong(id));
  if (
    cache.active() &&
    song?.id === id &&
    typeof song.title === "string" &&
    song.title.trim() &&
    typeof song.artist === "string" &&
    song.artist.trim()
  )
    return { ...song, url: `https://genius.com/songs/${id}` };
}

async function offlineResults(query: string, error: string): Promise<Page> {
  const [lyrics, notes] = await Promise.all([
    cachedSongs(query).catch(() => []),
    savedSongs(query).catch(() => []),
  ]);
  const hits = [
    ...new Map([...lyrics, ...notes].map((song) => [song.id, song])).values(),
  ];
  return {
    hits,
    error: hits.length ? "Genius unavailable. Showing saved songs." : error,
  };
}
async function results(call: Call, query: string): Promise<Page> {
  if (!navigator.onLine)
    return offlineResults(query, "No saved matches. You are offline.");
  try {
    return { hits: await call<Song[]>("search", query) };
  } catch (e) {
    const saved = await offlineResults(query, String(e));
    return /429|rate limit/i.test(String(e))
      ? { ...saved, error: String(e) }
      : saved;
  }
}

export async function remembered(track: Playing, signal: AbortSignal) {
  const cache = contextCache(signal);
  if (!normalize(track.artist) || !normalize(track.title)) return;
  const song = await cache.find({ ...track, id: "" }, null);
  if (!song) return;
  const saved = await cache.song(song.id);
  if (!saved?.notes || !saved.summary) return;
  const album = saved.summary.albumName;
  if (album && track.album && normalize(album) !== normalize(track.album))
    return;
  if (
    saved.albumId &&
    saved.summary.albumId &&
    saved.summary.albumId !== saved.albumId
  )
    return;
  return song;
}

async function matchPlaying(
  call: Call,
  track: Playing,
  current: () => boolean,
): Promise<Page> {
  if (!normalize(track.artist) || !normalize(track.title))
    return {
      hits: [],
      error: "The player didn't provide a title and artist. Search by hand.",
    };
  let error: string | undefined;
  const { found: hits, match: song } = await searchSong(
    track,
    null,
    async (query) => {
      const page = await results(call, query);
      error = page.error;
      return page.hits;
    },
    () => !error && current(),
  );
  if (error && /429|rate limit/i.test(error)) return { hits, error };
  if (song) return { song, hits };
  return {
    hits,
    error:
      error ??
      (hits.length
        ? "Choose the recording that matches your player."
        : noMatches),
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
  const idle = ready && revision !== null && !suspended && !shouldOpen;

  // Only the first idle launch may reopen a saved page. A new search, a
  // playback lookup or clearing the cache supersedes a pending device read.
  useEffect(() => {
    if (!window.LinerAndroid || !idle || generation.current !== 0) return;
    const controller = new AbortController();
    void lastSong(controller.signal)
      .catch(() => undefined)
      .then((song) => {
        if (controller.signal.aborted || generation.current !== 0) return;
        generation.current++;
        if (song) setPage({ song, hits: [song], restored: true });
      });
    return () => controller.abort();
  }, [idle]);

  // Position samples arrive faster than the lookup delay. Read the current
  // sample when its recording changes, not on every tick of the clock.
  const sample = useEffectEvent(() => track);
  useLayoutEffect(() => {
    const track = sample();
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
    const controller = new AbortController();
    // An album match is usable immediately, even when search is down. Never
    // replace an open page with a late result for the previous track.
    const current = () =>
      !controller.signal.aborted &&
      request === generation.current &&
      !document.hidden;
    function show(song: Song | undefined) {
      if (!song || !current()) return;
      controller.abort();
      handled.current = key;
      setPage({ song, hits: [song], key });
    }
    void remembered(track, controller.signal).then(show);
    // Let a skip settle before sending the song to Genius.
    const timer = window.setTimeout(async () => {
      if (!current()) return;
      const next = await matchPlaying(call, track, current);
      if (!current()) return;
      controller.abort();
      handled.current = track.key;
      setPage({ ...next, key: track.key });
    }, 600);
    return () => {
      controller.abort();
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
  const clear = useEffectEvent(() => {
    reset();
    handled.current = shouldOpen ? key : undefined;
  });
  useEffect(
    () =>
      onCacheChange((change, remote) => {
        if (change === "songs" || (remote && change === "account")) clear();
      }),
    [],
  );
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
    if (request === generation.current)
      setPage(
        next.hits.length || next.error ? next : { hits: [], error: noMatches },
      );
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
    openedFile: () => {
      if (generation.current === 0) generation.current++;
    },
    submit,
    select,
    browse,
    follow,
    reset,
  };
}
