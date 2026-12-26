import { Cover } from "./Cover.tsx";
import { useGuide, SetupGuide } from "./SetupGuide.tsx";
import { useGeniusAccount, GeniusSettings } from "./GeniusSettings.tsx";
import { invoke } from "@tauri-apps/api/core";
import { ReleaseDate } from "./ReleaseDate.tsx";
import { useState, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Mast } from "./Mast.tsx";
import "./style.css";
import { PhoneReader } from "./MobileReader.tsx";
import { useTimedLyrics, type Lookup } from "./useSynced.ts";
import type { Note, Song } from "./timing.ts";
import { PlaybackTime, PlayingOffer, SearchForm } from "./PlayingOffer.tsx";
import {
  useAndroidPlayback,
  usePosition,
  type Playing,
  type Playback,
} from "./useAndroidPlayback.ts";
import { usePhoneSearch } from "./usePhoneSearch.ts";

declare global {
  interface Window {
    LinerAndroid: {
      request: (id: number, action: string, value: string) => void;
      listenerSettings: () => void;
      open: (url: string) => void;
    };
    linerReply: (id: number, result: unknown) => void;
  }
}
let serial = 0;
const replies = new Map<number, (value: unknown) => void>();
window.linerReply = (id, result) => {
  replies.get(id)?.(result);
  replies.delete(id);
};
async function desktop<T>(action: string, value: string | number): Promise<T> {
  switch (action) {
    case "artwork":
      return invoke("artwork", JSON.parse(String(value)));
    case "search":
      return invoke("genius", { query: value });
    case "song":
      return invoke("genius", { overview: value });
    case "notes":
      return invoke("genius", { song: value });
    case "album":
      return invoke("genius", { album: value });
    default:
      throw Error("Unsupported reader command");
  }
}
function call<T>(action: string, value: string | number = "") {
  if (!window.LinerAndroid) return desktop<T>(action, value);
  return new Promise<T>((resolve, reject) => {
    const id = ++serial;
    replies.set(id, (r) =>
      typeof r === "string" ? reject(r) : resolve(r as T),
    );
    try {
      window.LinerAndroid.request(id, action, String(value));
    } catch (error) {
      replies.delete(id);
      reject(error);
    }
  });
}
function open(url: string) {
  if (!window.LinerAndroid) return invoke<void>("open_genius", { url });
  window.LinerAndroid.open(url);
}
const androidLyrics: Lookup = (track, revision) =>
  call("lyrics", JSON.stringify({ track, revision }));

type Details = {
  duration?: number;
  description?: string;
  albumId?: number;
  albumName?: string;
  cover?: string;
  albumArtist?: string;
  date?: string;
  url?: string;
};
function Album({ song }: { song: Details }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [album, setAlbum] = useState<Details>();
  const [error, setError] = useState("");
  function show() {
    dialog.current?.showModal();
    setError("");
    if (!album && song.albumId)
      call<Details>("album", song.albumId)
        .then(setAlbum)
        .catch((e) => setError(String(e)));
  }
  return (
    <>
      <button onClick={show}>About the album</button>
      <dialog ref={dialog} aria-label="About the album">
        <div className="album-content">
          <button
            className="close-album"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
          <h2>{song.albumName}</h2>
          <p className="body">
            {error ||
              (album
                ? album.description || "No description available."
                : "Loading…")}
          </p>
        </div>
      </dialog>
    </>
  );
}
const loadArt: import("./artwork.ts").RequestArt = (action, value) =>
  call("artwork", JSON.stringify({ action, value }));
function SongHeader({
  song,
  track,
  info,
  position,
}: {
  song: Song;
  track?: Playing;
  info?: Details;
  position?: number;
}) {
  const cover = track?.art || info?.cover;
  const artist = info?.albumArtist ?? song.artist;
  return (
    <div className="song-heading" data-following={Boolean(track)}>
      {cover && (
        <Cover
          src={cover}
          artist={artist}
          album={track?.album || info?.albumName || song.title}
          request={loadArt}
        />
      )}
      <h1 aria-live="polite">{song.title}</h1>
      <p>
        {song.artist}
        {track?.album && " · " + track.album}
        <ReleaseDate date={info?.date} />
      </p>
      {track && <PlaybackTime track={track} position={position} />}
    </div>
  );
}
function lyricsMode(
  source: string,
  info: Details | undefined,
  online: boolean,
) {
  if (source) return "off";
  return info && online ? "search" : "cache";
}
function useSongLyrics(
  song: Song,
  info: Details | undefined,
  source: string,
  track: Playing | undefined,
  active: boolean,
) {
  const result = useTimedLyrics(
    JSON.stringify(["genius", song.id, song.artist, song.title]),
    {
      title: song.title,
      artist: song.artist,
      album: track?.album || info?.albumName || "",
      duration: track?.duration || info?.duration || 0,
    },
    lyricsMode(source, info, !track || active),
    window.LinerAndroid ? androidLyrics : undefined,
  );
  return { ...result, source: source || result.source || "" };
}
function LyricsStatus({
  lyrics,
}: {
  lyrics: ReturnType<typeof useSongLyrics>;
}) {
  if (lyrics.source) return null;
  return (
    <p role="status">
      {lyrics.state === "loading"
        ? "Looking for timed lyrics…"
        : lyrics.message ||
          "No timed lyrics found. Open your own LRC or TXT file."}
      {lyrics.state === "error" && (
        <button onClick={lyrics.retry}>Retry lyrics</button>
      )}
    </p>
  );
}
function SongPage({
  song,
  track,
  active,
  source,
  update,
}: {
  song: Song;
  track?: Playing;
  active: boolean;
  source: string;
  update: (text: string) => void;
}) {
  const [notes, setNotes] = useState<Note[]>([]),
    [info, setInfo] = useState<Details>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true),
    [attempt, retry] = useState(0);
  const [fileError, setFileError] = useState("");
  const lyrics = useSongLyrics(song, info, source, track, active);
  const position = usePosition(active ? track : undefined);
  useEffect(() => {
    let live = true;
    setError("");
    setBusy(true);
    call<Details>("song", song.id)
      .then((result) => {
        if (live) setInfo(result ?? {});
      })
      .catch((e) => {
        if (!live) return;
        setInfo({});
        setError(String(e));
      });
    call<Note[]>("notes", song.id)
      .then((result) => {
        if (live) setNotes(result);
      })
      .catch((e) => {
        if (live) setError(String(e));
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [song.id, attempt]);
  return (
    <>
      <SongHeader info={info} song={song} track={track} position={position} />
      <nav>{info?.albumId ? <Album song={info} /> : null}</nav>
      {info?.description && info.description !== "?" && (
        <section className="summary">
          <header>
            <span>About the song</span>
          </header>
          <p>{info.description}</p>
        </section>
      )}
      <LyricsStatus lyrics={lyrics} />
      <LocalFile source={source} update={update} error={setFileError} />
      {fileError && <p role="alert">{fileError}</p>}
      {busy && <p role="status">Loading annotations…</p>}
      {error && (
        <p role="alert">
          {error} <button onClick={() => retry(attempt + 1)}>Retry</button>
        </p>
      )}
      {!busy && !error && !notes.length && (
        <p>No Genius annotations for this song.</p>
      )}
      <PhoneReader source={lyrics.source} notes={notes} position={position} />
    </>
  );
}
function LocalFile({
  source,
  update,
  error,
}: {
  source: string;
  update: (text: string) => void;
  error: (message: string) => void;
}) {
  async function attach(file?: File) {
    if (!file) return;
    try {
      if (file.size > 500000 || !file.name.match(/\.(txt|lrc)$/i))
        throw Error("Choose a .txt or .lrc file under 500 KB.");
      const text = (await file.text()).trim();
      if (!text || text.includes("\0"))
        throw Error("Choose a non-empty text file.");
      update(text);
      error("");
    } catch (e) {
      error(String(e));
    }
  }
  return (
    <nav>
      <label>
        {source ? "Replace lyrics" : "Open lyrics · LRC or TXT"}
        <input
          type="file"
          accept=".lrc,.txt"
          onChange={(e) => {
            void attach(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>
      {source && <button onClick={() => update("")}>Remove</button>}
    </nav>
  );
}
type Search = ReturnType<typeof usePhoneSearch>;

function useLocalFile(search: Search, track?: Playing) {
  const [manual, setManual] = useState("");
  const [local, setLocal] = useState<{ key: string; text: string }>();
  const key = search.song ? search.key : track?.key;
  if (!key) return { source: manual, update: setManual };
  return {
    source: local?.key === key ? local.text : "",
    update: (text: string) => setLocal({ key, text }),
  };
}

function playbackStatus(track?: Playing) {
  if (!track) return "Reader";
  return (
    (track.playing ? "Playing" : "Paused") + " · " + (track.app || "Player")
  );
}

function Phone() {
  const [settings, setSettings] = useState(false);
  const android = window.LinerAndroid ? call : undefined;
  const playback = useAndroidPlayback(android);
  const account = useGeniusAccount(android, (ok) => {
    search.reset();
    setSettings(!ok);
  });
  const connected = account.revision !== null;
  const guide = useGuide(!account.saving, connected);
  const suspended = settings || guide.visible || account.saving;
  const search = usePhoneSearch(call, playback, account.revision, suspended);
  const { song, error } = search;
  const live = song && search.live;
  const file = useLocalFile(search, playback.track);
  return (
    <main className="phone">
      <SetupGuide phone guide={guide} account={account} />
      <Mast
        status={playbackStatus(live)}
        playing={live?.playing}
        settings={() => setSettings(!settings)}
        genius={song ? () => open(song.url) : undefined}
        linkTitle="Open song on Genius"
      />
      {settings && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const token = String(
              new FormData(e.currentTarget).get("token"),
            ).trim();
            if (token) void account.update(token);
          }}
        >
          <button
            type="button"
            className="show-guide"
            onClick={() => {
              setSettings(false);
              guide.replay();
            }}
          >
            Setup guide
          </button>
          {window.LinerAndroid && (
            <button
              type="button"
              onClick={() => {
                setSettings(false);
                window.LinerAndroid.listenerSettings();
              }}
            >
              Manage notification access
            </button>
          )}
          <GeniusSettings account={account} />
          <p>
            {android &&
              "With notification access and Genius connected, Liner automatically searches Genius for each playing song by title and artist. "}
            Liner sends the title, artist, album and duration to LRCLIB for
            timed lyrics. Your files stay on this device.
          </p>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {!settings && account.error && <p role="alert">{account.error}</p>}
      {song ? (
        <>
          <button onClick={search.browse}>← Search results</button>
          <SongPage
            key={JSON.stringify([song.id, search.key])}
            song={song}
            track={live}
            active={playback.ready && !suspended}
            {...file}
          />
        </>
      ) : (
        <SearchPage
          search={search}
          playback={playback}
          settings={settings}
          setSettings={setSettings}
          connected={connected}
          {...file}
        />
      )}
    </main>
  );
}
function SearchPage({
  search,
  playback,
  settings,
  setSettings,
  connected,
  source,
  update,
}: {
  search: Search;
  playback: Playback;
  settings: boolean;
  setSettings: (open: boolean) => void;
  connected: boolean;
  source: string;
  update: (text: string) => void;
}) {
  const [error, setError] = useState("");
  const position = usePosition(
    playback.ready && !settings ? playback.track : undefined,
  );
  return (
    <>
      {window.LinerAndroid && !settings && (
        <PlayingOffer
          playback={playback}
          connected={connected}
          matching={!!search.live && !!search.busy}
          retry={!!search.live && !!search.error}
          follow={search.follow}
          connect={() => setSettings(true)}
          position={position}
        />
      )}
      {connected && <SearchForm search={search} />}
      <LocalFile
        source={source}
        update={(text) => {
          update(text);
          if (text) setSettings(false);
        }}
        error={setError}
      />
      {error && <p role="alert">{error}</p>}
      <PhoneReader
        key={playback.track?.key}
        source={source}
        position={position}
      />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Phone />);
