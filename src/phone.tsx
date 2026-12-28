import { AndroidAuto, useAutoLink } from "./AndroidAuto.tsx";
import { SavedSongs } from "./SavedSongs.tsx";
import { Cover } from "./Cover.tsx";
import { useGuide, SetupGuide } from "./SetupGuide.tsx";
import {
  useGeniusAccount,
  GeniusSettings,
  openTokenSettings,
} from "./GeniusSettings.tsx";
import { call, open, loadArt } from "./readerBridge.ts";
import { ReaderAlbum } from "./ReaderAlbum.tsx";
import { ReleaseDate } from "./ReleaseDate.tsx";
import { useState } from "react";
import { useReaderContext, useReaderBookmark } from "./useReaderContext.ts";
import type { Details } from "./contextCache.ts";
import { createRoot } from "react-dom/client";
import { Mast } from "./Mast.tsx";
import "./style.css";
import { BarsLoading, BarsSetting, ClearBars } from "./Bars.tsx";
import { useBarPreference } from "./barSettings.ts";
import { PhoneReader } from "./MobileReader.tsx";
import { useTimedLyrics, type Lookup } from "./useSynced.ts";
import { normalize, type Song } from "./timing.ts";
import { PlaybackTime, PlayingOffer, SearchForm } from "./PlayingOffer.tsx";
import {
  useAndroidPlayback,
  songBars,
  barClock,
  usePosition,
  type Playing,
  type Playback,
} from "./useAndroidPlayback.ts";
import { usePhoneSearch } from "./usePhoneSearch.ts";

const androidLyrics: Lookup = (track, revision) =>
  call("lyrics", JSON.stringify({ track, revision }));

function albumData(song: Song, track?: Playing, info?: Details) {
  const title = track?.album || info?.albumName || "";
  const same =
    !info?.albumName || normalize(title) === normalize(info.albumName);
  const artist =
    track?.albumArtist || (same && info?.albumArtist) || song.artist;
  return { title, artist, id: same ? info?.albumId : undefined };
}
function Album({
  song,
  track,
  info,
  details,
  pending,
  retry,
}: {
  song: Song;
  track?: Playing;
  info?: Details;
  details?: Details;
  pending: boolean;
  retry?: () => void;
}) {
  const data = albumData(song, track, info);
  return (
    <ReaderAlbum {...data} details={details} pending={pending} retry={retry} />
  );
}
function SongHeader({
  song,
  track,
  info,
  position,
  savedOnly,
}: {
  song: Song;
  track?: Playing;
  info?: Details;
  position?: number;
  savedOnly: boolean;
}) {
  const cover = track?.art || (!savedOnly && info?.cover);
  const { artist, title } = albumData(song, track, info);
  return (
    <div className="song-heading" data-following={Boolean(track)}>
      {cover && (
        <Cover
          key={JSON.stringify([title, artist])}
          src={cover}
          artist={artist}
          album={title}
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
function lyricsMode(source: string, online: boolean, savedOnly: boolean) {
  if (source) return "off";
  if (savedOnly) return "saved";
  return online ? "search" : "cache";
}
function useSongLyrics(
  song: Song,
  info: Details | undefined,
  source: string,
  track: Playing | undefined,
  active: boolean,
  savedOnly: boolean,
) {
  const result = useTimedLyrics(
    JSON.stringify(["genius", song.id, song.artist, song.title]),
    {
      title: song.title,
      artist: song.artist,
      album: track?.album || info?.albumName || "",
      duration: track?.duration || info?.duration || 0,
    },
    lyricsMode(source, active, savedOnly),
    window.LinerAndroid ? androidLyrics : undefined,
  );
  return { ...result, source: source || result.source || "" };
}
function LyricsStatus({
  lyrics,
}: {
  lyrics: ReturnType<typeof useSongLyrics>;
}) {
  const [bars] = useBarPreference();
  if (lyrics.source) return null;
  if (lyrics.state === "loading" && bars) return <BarsLoading />;
  return (
    <p role="status">
      {lyrics.state === "loading"
        ? "Looking for timed lyrics…"
        : lyrics.message ||
          "No timed lyrics found. Open your own LRC or TXT file."}
      {lyrics.state === "error" && (
        <button type="button" onClick={lyrics.retry}>
          Retry lyrics
        </button>
      )}
    </p>
  );
}
function SavedCopy({ refresh }: { refresh: () => void }) {
  const [offline, setOffline] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (navigator.onLine) refresh();
          else setOffline(true);
        }}
      >
        Refresh song
      </button>
      <small role="status">
        {offline
          ? "You are offline. Connect to refresh this song."
          : "Saved copy. Refresh checks Genius and LRCLIB for updates."}
      </small>
    </>
  );
}
function AnnotationStatus({
  busy,
  error,
  retry,
  savedOnly,
  context,
}: ReturnType<typeof useReaderContext>) {
  if (busy) return <p role="status">Loading annotations…</p>;
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button type="button" onClick={retry}>
          Retry
        </button>
      </p>
    );
  if (context.notes?.length) return null;
  return (
    <p>
      {savedOnly
        ? "No saved annotations for this song."
        : "No Genius annotations for this song."}
    </p>
  );
}
function SongPage({
  song,
  track,
  active,
  restored,
  source,
  update,
}: {
  song: Song;
  track?: Playing;
  active: boolean;
  restored: boolean;
  source: string;
  update: (text: string) => void;
}) {
  const reader = useReaderContext(song, track, active, restored);
  const { context, ready, retry, albumPending, savedOnly } = reader;
  const { notes = [], summary: info } = context;
  const [fileError, setFileError] = useState("");
  const lyrics = useSongLyrics(
    song,
    info,
    source,
    track,
    ready && active,
    savedOnly,
  );
  useReaderBookmark(context, lyrics.state === "ok", savedOnly);
  const position = usePosition(active ? track : undefined);
  return (
    <>
      <SongHeader
        info={info}
        song={song}
        track={track}
        position={position}
        savedOnly={savedOnly}
      />
      <nav>
        {savedOnly && <SavedCopy refresh={retry} />}
        <Album
          song={song}
          track={track}
          info={info}
          details={context.album}
          pending={albumPending}
          retry={savedOnly ? undefined : retry}
        />
      </nav>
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
      <AnnotationStatus {...reader} />
      <PhoneReader
        visible={active}
        source={lyrics.source}
        file={lyrics.lyricsfile}
        notes={notes}
        position={position}
        {...songBars(song, active, track, info)}
      />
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
      {source && (
        <button type="button" onClick={() => update("")}>
          Remove
        </button>
      )}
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
  const car = useAutoLink(search, playback.track, file.source);
  return (
    <main className="phone">
      <SetupGuide
        phone
        guide={guide}
        account={account}
        openSettings={() => openTokenSettings(setSettings)}
      />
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
          <BarsSetting />
          <ClearBars />
          <GeniusSettings account={account} />
          <p>
            {android &&
              "With notification access and Genius connected, Liner automatically searches Genius for each playing song by title and artist. "}
            Liner sends the title, artist, album and duration to LRCLIB for
            timed lyrics. Your files stay on this device.
          </p>
          <AndroidAuto settings={car} />
          <SavedSongs />
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {!settings && account.error && <p role="alert">{account.error}</p>}
      {song ? (
        <>
          <button type="button" onClick={search.browse}>
            ← Search results
          </button>
          <SongPage
            key={JSON.stringify([song.id, search.key])}
            song={song}
            track={live}
            active={playback.ready && !suspended}
            restored={!!search.restored}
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
          if (text) {
            search.openedFile();
            setSettings(false);
          }
        }}
        error={setError}
      />
      {error && <p role="alert">{error}</p>}
      <PhoneReader
        key={playback.track?.key}
        visible={!settings}
        recording={
          playback.track
            ? JSON.stringify([playback.track.key, playback.track.duration])
            : ""
        }
        clock={barClock(playback.ready && !settings, playback.track)}
        source={source}
        position={position}
      />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Phone />);
