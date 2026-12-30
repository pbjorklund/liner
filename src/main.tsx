import { useGuide, SetupGuide } from "./SetupGuide.tsx";
import {
  GeniusSettings,
  useGeniusAccount,
  openTokenSettings,
} from "./GeniusSettings.tsx";
import { SavedSongs } from "./SavedSongs.tsx";
import {
  LibrarySettings,
  useLrcLibrary,
  type Library,
} from "./LibrarySettings.tsx";
import { onCacheChange } from "./cacheEvents.ts";
import { useSynced } from "./useSynced.ts";
import { useTheme } from "./useTheme.ts";
import { PlayerSetting } from "./PlayerSetting.tsx";
import { useDesktopPlayback, type DesktopTrack } from "./useDesktopPlayback.ts";
import { resolve } from "./library.ts";
import { barPlayback, type PlaybackClock } from "./playbackClock.ts";
import { useEffect, useState, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { Mast } from "./Mast.tsx";
import { SongActions } from "./SongActions.tsx";
import { reading, parseLrc } from "./timing.ts";
import { TrackOptions, ReadingControls } from "./TrackOptions.tsx";
import { Insights } from "./Insights.tsx";
import { songQuery } from "./songSearch.ts";
import { useSongContext } from "./useSongContext.ts";
import { Reader } from "./Reader.tsx";
import { LiveLayout } from "./LiveLayout.tsx";
import { BarsProvider, ClearBars, useBarSource } from "./Bars.tsx";
import "./style.css";
import { TvProvider, TvSetting, TvDisplay } from "./TvMode.tsx";
function App() {
  useTheme();
  const [settings, setSettings] = useState(false);
  const {
    player,
    choosePlayer,
    track,
    status,
    followTab,
    clock,
    position,
    saveError,
  } = useDesktopPlayback();
  const account = useGeniusAccount(undefined, (ok) => {
    if (ok) setSettings(false);
  });
  const guide = useGuide(!account.saving, account.revision !== null);
  const recording =
    track &&
    JSON.stringify([
      track.player,
      track.session,
      track.id,
      track.artist,
      track.title,
      track.album,
    ]);
  const library = useLrcLibrary(recording);
  return (
    <main>
      <SetupGuide
        guide={guide}
        account={account}
        openSettings={() => openTokenSettings(setSettings)}
      />
      {!settings && account.error && <p role="alert">{account.error}</p>}
      {library.folder.error && <p role="alert">{library.folder.error}</p>}
      {settings && (
        <div
          className="scrim"
          onClick={(e) => e.target === e.currentTarget && setSettings(false)}
          onKeyDown={(e) => e.key === "Escape" && setSettings(false)}
        >
          <form
            className="sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Settings"
            onSubmit={(e) => {
              e.preventDefault();
              const value = String(
                new FormData(e.currentTarget).get("token"),
              ).trim();
              if (value) void account.update(value);
            }}
          >
            <header className="sheet-head">
              <b>Settings</b>
              <button type="button" onClick={() => setSettings(false)}>
                Close
              </button>
            </header>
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
            <TvSetting close={() => setSettings(false)} />
            <PlayerSetting choice={player} onChange={choosePlayer} />
            {saveError && <p role="alert">{saveError}</p>}
            <LibrarySettings {...library} />
            <ClearBars />
            <GeniusSettings account={account} />
            <SavedSongs />
          </form>
        </div>
      )}
      {track ? (
        <Session
          key={recording}
          track={track}
          library={library.available}
          lookupReady={guide.introduced && library.ready}
          clock={clock}
          position={position}
          revision={account.revision}
          connect={() => setSettings(true)}
          player={player}
        />
      ) : (
        <>
          <TvDisplay
            player={player.name ? player.label : ""}
            waiting={status}
          />
          <Mast
            status={player.name ? `Waiting · ${player.label}` : "Waiting"}
            settings={() => setSettings(true)}
          />
          <div className="empty">
            <p role="status">{status}</p>
            {followTab && (
              <button onClick={followTab}>Follow current tab</button>
            )}
          </div>
        </>
      )}
    </main>
  );
}
function missingLyrics(
  synced: ReturnType<typeof useSynced>,
  track: DesktopTrack,
  revision: number | null,
) {
  if (!track.artist)
    return "The player didn't share an artist. Add a local LRC file in Track options.";
  const explanation =
    synced.state === "error"
      ? synced.message
      : "No synced lyrics are available. You can still read the annotations below or add a local LRC file.";
  return (
    <>
      {explanation}
      {revision === null && " Connect Genius to load annotations."}
    </>
  );
}
function lyricsPlaceholder({
  synced,
  track,
  revision,
  connect,
  hasLyrics,
  hasNotes,
}: {
  synced: ReturnType<typeof useSynced>;
  track: DesktopTrack;
  revision: number | null;
  connect: () => void;
  hasLyrics: boolean;
  hasNotes: boolean;
}) {
  if (hasLyrics) return null;
  if (synced.state === "loading")
    return (
      <div className="lines" aria-busy="true">
        <div className="skeleton" aria-label="Looking up synced lyrics">
          {[92, 68, 84, 55, 78].map((w) => (
            <i key={w} style={{ width: w + "%" }} />
          ))}
        </div>
      </div>
    );
  if (hasNotes) return null;
  return (
    <section className="empty">
      <h2>No synced lyrics yet</h2>
      <p>{missingLyrics(synced, track, revision)}</p>
      {synced.state === "error" && (
        <button onClick={synced.retry}>Retry lyrics</button>
      )}
      <button onClick={connect}>Library settings</button>
    </section>
  );
}
function ReaderNotices({
  problem,
  message,
  retry,
  cleared,
  reload,
}: {
  problem: string;
  message: string;
  retry: () => void;
  cleared: boolean;
  reload: () => void;
}) {
  return (
    <>
      {problem && <p role="alert">{problem}</p>}
      {cleared && (
        <div className="bar">
          <button onClick={reload}>Reload this song</button>
        </div>
      )}
      {message && (
        <div className="bar">
          {message}
          {!message.endsWith("…") && <button onClick={retry}>Retry</button>}
        </div>
      )}
    </>
  );
}
function Session({
  track,
  library,
  lookupReady,
  clock,
  position,
  revision,
  connect,
  player,
}: {
  player: { name: string; label: string };
  track: DesktopTrack;
  library: Library;
  lookupReady: boolean;
  clock?: PlaybackClock;
  position?: number;
  revision: number | null;
  connect: () => void;
}) {
  const key =
    "liner:" + JSON.stringify(track.id || [track.artist, track.title]);
  const [manual, setSource] = useState(() => localStorage.getItem(key) ?? "");
  const matchFile = useMemo(
    () => resolve(track, library),
    [library, track.id, track.title, track.album, track.artist, track.duration],
  );
  const [cleared, setCleared] = useState(false);
  useEffect(
    () =>
      onCacheChange((change) => {
        if (change === "songs") setCleared(true);
      }),
    [],
  );
  const synced = useSynced(track, matchFile, !!manual || cleared, lookupReady);
  const source = manual || synced.source;
  const playback = barPlayback(track, clock);
  const recording = JSON.stringify([
    track.id,
    track.artist,
    track.title,
    track.album,
    track.duration,
  ]);
  const barInput = useBarSource(source, synced.lyricsfile, recording);
  const [offset, setOffset] = useState(
    () => Number(localStorage.getItem(key + ":offset")) || 0,
  );
  function adjust(value: number) {
    try {
      localStorage.setItem(key + ":offset", String(value));
      setOffset(value);
    } catch (e) {
      setProblem(String(e));
    }
  }
  const [problem, setProblem] = useState("");
  const [mode, setMode] = useState<"live" | "all">("live");
  const choices = useSongContext(track, key, cleared ? null : revision);
  const { context, song, notes, message, retry } = choices;
  const model = useMemo(() => reading(source ?? "", notes), [source, notes]);
  const query = songQuery(track);
  async function seek(at: number) {
    setProblem("");
    try {
      await invoke("seek", {
        player: track.player,
        seekKey: track.seekKey,
        positionMs: Math.max(0, at + offset),
      });
      return true;
    } catch (error) {
      setProblem(String(error));
      return false;
    }
  }
  function open(url: string) {
    invoke("open_genius", { url }).catch((e) => setProblem(String(e)));
  }
  async function attach(file?: File) {
    if (!file) return;
    try {
      if (file.size > 500000) throw Error("Choose an LRC file under 500 KB.");
      const text = await file.text();
      if (!parseLrc(text).length)
        throw Error("No timestamps found. Choose a synced LRC file.");
      localStorage.setItem(key, text);
      adjust(0);
      setSource(text);
      setMode("live");
      setProblem("");
    } catch (e) {
      setProblem(String(e));
    }
  }
  return (
    <LiveLayout>
      <BarsProvider
        key={barInput.key}
        recording={recording}
        source={barInput.source}
        loading={synced.state === "loading"}
        file={barInput.file}
        clock={{ ...playback, offset, seek }}
      >
        <Mast
          status={`${track.playing ? "Playing" : "Paused"} · ${track.source || player.label}`}
          playing={track.playing}
          settings={connect}
          genius={() =>
            open(
              song?.url ||
                "https://genius.com/search?q=" + encodeURIComponent(query),
            )
          }
          linkTitle={song ? "Open song on Genius" : "Search Genius"}
        />
        <header className="track-header">
          <Insights
            position={position}
            key={song?.id}
            context={context}
            revision={revision}
            track={track}
          />
          <TrackOptions>
            <SongActions
              source={source}
              attach={attach}
              connected={revision !== null}
              connect={connect}
              choices={choices}
              remove={
                manual
                  ? () => {
                      localStorage.removeItem(key);
                      setSource("");
                      adjust(0);
                    }
                  : undefined
              }
            />
            <ReadingControls
              timed={model.timed}
              source={source}
              manual={manual}
              notesCount={model.ordered.length}
              mode={mode}
              setMode={setMode}
              filename={matchFile?.name}
              origin={synced.origin}
              offset={offset}
              adjust={adjust}
            />
          </TrackOptions>
        </header>
        <ReaderNotices
          problem={problem}
          message={message}
          retry={retry}
          cleared={cleared}
          reload={() => setCleared(false)}
        />
        <TvDisplay
          player={track.source || player.label}
          key={"tv:" + source}
          track={track}
          model={model}
          position={position}
          offset={offset}
          message={message}
        />
        <Reader
          key={source || "empty"}
          reading={model}
          allNotes={model.ordered.length > 0 && (!source || mode === "all")}
          position={position === undefined ? undefined : position - offset}
          seek={seek}
          offset={offset}
        >
          {lyricsPlaceholder({
            synced,
            track,
            revision,
            connect,
            hasLyrics: !!source,
            hasNotes: !!notes.length,
          })}
        </Reader>
      </BarsProvider>
    </LiveLayout>
  );
}
createRoot(document.getElementById("root")!).render(
  <TvProvider>
    <App />
  </TvProvider>,
);
