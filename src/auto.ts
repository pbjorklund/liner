import { catalog } from "./catalog.ts";
import { cachedContext } from "./albumContext.ts";
import { onCacheChange } from "./cacheEvents.ts";
import { contextCache, savedSongs } from "./contextCache.ts";
import { cachedSongs, readCached, revised } from "./lyricsCache.ts";
import { lookupLyrics } from "./lyricLookup.ts";
import { androidLyrics, call, cancelReaderRequests } from "./readerBridge.ts";
import { searchSong } from "./songSearch.ts";
import {
  autoMatch,
  currentLine,
  type Line,
  type Note,
  normalize,
  reading,
  type Song,
} from "./timing.ts";
import { type Playing, sample } from "./useAndroidPlayback.ts";
import { remembered } from "./usePhoneSearch.ts";

// Only the bound Android Auto service loads this entry point. Keep the clock,
// cache and provider work on the phone and return one small, plain-text frame.
type Input = {
  track?: Parameters<typeof sample>[0];
  access: boolean;
  connected: boolean;
  selection?: string;
  cleared?: boolean;
  accountChanged?: boolean;
};
type Selection = { key: string; song?: Song; source: string };
declare global {
  interface Window {
    linerAuto: (input: Input) => object;
  }
}

function short(value: string) {
  const text = value.slice(0, 512).replace(/\s+/gu, " ").trim();
  const chars = Array.from(text);
  return chars.length > 72 ? `${chars.slice(0, 71).join("")}…` : text;
}

function notice(status: string, credit = "") {
  return { status, credit };
}

// Two title/subtitle pairs. Keep one line above the cue, then use spare
// slots at either end of the song for the nearest remaining lyrics.
function lyricWindow(lines: Line[], index: number) {
  const before: string[] = [];
  const after: string[] = [];
  for (let i = index - 1; i >= 0 && before.length < 3; i--) {
    if (lines[i].text) before.unshift(lines[i].text);
  }
  const ahead = before.length ? 2 : 3;
  for (let i = index + 1; i < lines.length && after.length < ahead; i++) {
    if (lines[i].text) after.push(lines[i].text);
  }
  const lyrics = [...before, lines[index]?.text || "♪", ...after].slice(-4);
  return {
    lyrics: lyrics.map(short),
    current: lyrics.length - after.length - 1,
  };
}

function passage(model: ReturnType<typeof reading>, track: Playing) {
  if (!model.timed) return notice("No timed lyrics");
  if (track.positionKnown === false)
    return notice("Playback position unavailable");
  const index = currentLine(model.lines, track.position);
  const excerpt = lyricWindow(model.lines, index);
  const note = model.aligned[index]?.[0];
  if (!note) return excerpt;
  return {
    ...excerpt,
    note: short(note.body),
    credit: short(
      `Genius · Note ${model.numbers.get(note.id)} · ${note.author || "Community"}`,
    ),
  };
}

async function savedMatch(track: Playing, signal: AbortSignal) {
  const known = await remembered(track, signal).catch(() => undefined);
  if (signal.aborted) return;
  if (
    known &&
    Number.isSafeInteger(known.id) &&
    known.id > 0 &&
    typeof known.artist === "string" &&
    typeof known.title === "string" &&
    autoMatch(track, [known])
  )
    return known;
  const { title } = catalog(track);
  const [lyrics, notes] = await Promise.all([
    cachedSongs(title).catch(() => []),
    savedSongs(title).catch(() => []),
  ]);
  const cards = new Map([...lyrics, ...notes].map((song) => [song.id, song]));
  const match = autoMatch(track, [...cards.values()]);
  if (!match || signal.aborted) return;
  const row = await cachedContext(track, contextCache(signal), match);
  const album = row.summary?.albumName;
  if (track.album && album && normalize(track.album) !== normalize(album))
    return;
  return match;
}

async function loadLyrics(track: Playing, song: Song, signal: AbortSignal) {
  const key = JSON.stringify(["genius", song.id, song.artist, song.title]);
  const saved = await readCached(key).catch(() => undefined);
  if ((saved && !saved.plain) || signal.aborted || !navigator.onLine)
    return saved?.source;
  const request = {
    title: song.title,
    artist: song.artist,
    album: track.album,
    duration: track.duration,
  };
  const reply = await lookupLyrics(
    request,
    saved,
    androidLyrics,
    () => !signal.aborted && navigator.onLine,
  );
  return revised(key, saved, reply, Date.now())?.source;
}

async function loadNotes(track: Playing, song: Song, signal: AbortSignal) {
  const row = await cachedContext(track, contextCache(signal), song);
  if (row.notes || signal.aborted || !navigator.onLine) return row.notes;
  return call<Note[]>("notes", song.id);
}

function failure(error: string) {
  if (/rejected access|connect genius|HTTP 40[13]/i.test(error))
    return "Reconnect Genius on your phone when parked";
  if (/LRCLIB asked Liner to wait/i.test(error))
    return "LRCLIB rate limit · Try later";
  if (/429|rate limit/i.test(error)) return "Genius rate limit · Try later";
  return navigator.onLine
    ? "Lyrics unavailable · Try again later"
    : "No saved lyrics · Offline";
}

// Nothing browsed here becomes phone history or updates the phone bookmark.
class Recording {
  readonly controller = new AbortController();
  readonly since = performance.now();
  private requested = false;
  private retryOnline = false;
  private message = "Looking for timed lyrics…";
  private source: string;
  private notes?: Note[];
  private model?: ReturnType<typeof reading>;

  constructor(
    readonly key: string,
    readonly selected: Selection | undefined,
    readonly connected: boolean,
  ) {
    this.source = selected?.source ?? "";
    if (this.source) this.model = reading(this.source, []);
  }

  private async find(track: Playing) {
    const { signal } = this.controller;
    if (this.selected?.song) return this.selected.song;
    if (!normalize(track.artist) || !normalize(track.title)) {
      this.message = "Missing title or artist";
      return;
    }
    const cached = await savedMatch(track, signal);
    if (cached || signal.aborted) return cached;
    if (!navigator.onLine) {
      this.message = "No saved match · Offline";
      return;
    }
    // Already checked the saved copies. Don't repeat an unsuccessful search
    // against a different edition in the phone's manual search results.
    const { match, found } = await searchSong(
      track,
      null,
      (query) => call<Song[]>("search", query),
      () => !signal.aborted && navigator.onLine,
    );
    if (!match)
      this.message = found.length
        ? "Choose a recording on your phone when parked"
        : "No matching recording";
    return match;
  }

  private async load(track: Playing) {
    const { signal } = this.controller;
    const song = await this.find(track);
    if (!song || signal.aborted) return;
    // Show each part as soon as it arrives, even if the other service fails.
    await Promise.all([this.annotate(track, song), this.lyrics(track, song)]);
  }

  private async annotate(track: Playing, song: Song) {
    if (this.notes) return;
    const { signal } = this.controller;
    const notes = await loadNotes(track, song, signal).catch(() => undefined);
    if (!notes || signal.aborted) return;
    this.notes = notes;
    if (this.source) this.model = reading(this.source, notes);
  }

  private async lyrics(track: Playing, song: Song) {
    if (this.source) return;
    const { signal } = this.controller;
    const source = await loadLyrics(track, song, signal);
    if (signal.aborted) return;
    this.message = navigator.onLine
      ? "No timed lyrics"
      : "No saved lyrics · Offline";
    if (source) {
      this.source = source;
      this.model = reading(source, this.notes ?? []);
    }
  }

  private async request(track: Playing) {
    this.requested = true;
    this.retryOnline = false;
    const offline = !navigator.onLine;
    try {
      await this.load(track);
    } catch (error) {
      this.message = failure(String(error));
      if (
        /429|rate limit|asked Liner to wait|rejected access/i.test(
          String(error),
        )
      )
        return;
    }
    this.retryOnline =
      (offline || !navigator.onLine) && (!this.model || !this.notes);
  }

  show(track: Playing) {
    const ready = !this.requested || (this.retryOnline && navigator.onLine);
    if (ready && this.connected && performance.now() - this.since >= 600)
      void this.request(track);
    if (this.model) return passage(this.model, track);
    if (!this.connected) return notice("Connect Genius in Liner when parked");
    return notice(this.message);
  }
}

let active: Recording | undefined;
let selected: Selection | undefined;
let previous: Playing | undefined;
let cleared: string | undefined;
function reset() {
  active?.controller.abort();
  cancelReaderRequests();
  active = undefined;
}
function forget() {
  reset();
  selected = undefined;
  cleared = previous?.key;
}
onCacheChange((change) => {
  if (change !== "accountReady") forget();
});
function follow(track: Playing, connected: boolean) {
  const choice = selected?.key === track.key ? selected : undefined;
  if (track.key !== cleared || choice || !connected) cleared = undefined;
  if (cleared) return notice("Saved data changed · Waiting for the next song");
  if (
    active?.key !== track.key ||
    active.selected !== choice ||
    active.connected !== connected
  ) {
    reset();
    active = new Recording(track.key, choice, connected);
  }
  return active.show(track);
}

window.linerAuto = (input) => {
  if (input.cleared || input.accountChanged) forget();
  if (input.selection !== undefined)
    selected = input.selection ? JSON.parse(input.selection) : undefined;
  const track =
    input.track && input.access ? sample(input.track, previous) : undefined;
  previous = track;
  if (!track) {
    if (active) reset();
    selected = undefined;
    return input.access
      ? notice("Waiting for music", "Start a song in your music app.")
      : notice(
          "Notification access is off",
          "When parked, grant access in Liner on your phone.",
        );
  }
  // At startup a paused session can be the last thing played days ago.
  if (!track.started) {
    if (active) reset();
    return notice("Resume music in your player");
  }
  return {
    title: short(track.title),
    artist: short(track.artist),
    album: short(track.album),
    paused: !track.playing,
    ...follow(track, input.connected),
  };
};
