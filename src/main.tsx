import { useGuide, SetupGuide } from "./SetupGuide.tsx";
import { GeniusSettings, useGeniusAccount } from "./GeniusSettings.tsx";
import { TitleBarSetting } from "./TitleBarSetting.tsx";
import { useFolder } from "./useFolder.ts";
import { useSynced } from "./useSynced.ts";
import { useTheme } from "./useTheme.ts";
import { PlaybackClock } from "./playbackClock.ts";
import { collection, importFiles, resolve } from "./library.ts";
import { useEffect, useState, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { Mast } from "./Mast.tsx";
import { FilePlus } from "lucide-react";
import {
  reading,
  parseLrc,
  type Note,
  type Song,
  type Track,
} from "./timing.ts";
import { TrackOptions, ReadingControls } from "./TrackOptions.tsx";
import { Insights } from "./Insights.tsx";
import { searchSong, songQuery } from "./songSearch.ts";
import { Reader } from "./Reader.tsx";
import "./style.css";
import { TvProvider, TvSetting, TvDisplay } from "./TvMode.tsx";
type Library = Awaited<ReturnType<typeof collection>>;
function App() {
  useTheme();
  const [library, setLibrary] = useState<Library>([]),
    [libraryError, setLibraryError] = useState(""),
    [busy, setBusy] = useState(true);
  const [timerClock] = useState(() => new PlaybackClock());
  async function load(files?: File[]) {
    setBusy(true);
    setLibraryError("");
    try {
      setLibrary(
        await (files
          ? files.length
            ? importFiles(files)
            : collection([])
          : collection()),
      );
    } catch (err) {
      setLibraryError(String(err));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const [track, setTrack] = useState<Track | null>(null),
    [status, setStatus] = useState("Connecting to SONE…"),
    [settings, setSettings] = useState(false);
  const account = useGeniusAccount();
  const guide = useGuide(!account.saving, account.revision !== null);
  const folder = useFolder(track?.id || track?.title || "");
  const available = useMemo(() => {
    const names = new Set(folder.files.map((item) => item.name));
    return [...folder.files, ...library.filter((old) => !names.has(old.name))];
  }, [folder.files, library]);
  useEffect(() => {
    let stopped = false,
      timer: number;
    async function poll() {
      try {
        const next = await invoke<Track | null>("playback");
        if (next) timerClock.update(next, performance.now());
        setTrack(next);
        setStatus("Play a track in SONE.");
      } catch (e) {
        setTrack(null);
        setStatus(String(e));
      }
      if (!stopped) timer = window.setTimeout(poll, 150);
    }
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
  return (
    <main>
      <SetupGuide
        guide={guide}
        connected={account.revision !== null}
        error={account.error}
        save={account.update}
        openClients={() =>
          invoke("open_genius", { url: "https://genius.com/api-clients" })
        }
      />
      {!settings && account.error && <p role="alert">{account.error}</p>}
      {folder.error && <p role="alert">{folder.error}</p>}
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
              if (value)
                void account.update(value).then((ok) => {
                  if (ok) setSettings(false);
                });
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
            <TitleBarSetting />
            <section className="card">
              <strong>Live folder · {folder.files.length} timed files</strong>
              <p style={{ overflowWrap: "anywhere" }}>
                {folder.path ||
                  "Connect a local or mounted LRC folder once. Liner checks for changes on each track and every 15 seconds."}
              </p>
              <nav>
                <button
                  type="button"
                  disabled={folder.busy}
                  onClick={() => folder.select("choose")}
                >
                  {folder.path ? "Change folder" : "Connect folder"}
                </button>
                {folder.path && (
                  <>
                    <button type="button" onClick={folder.refresh}>
                      Refresh
                    </button>
                    <button
                      type="button"
                      disabled={folder.busy}
                      onClick={() => folder.select("disconnect")}
                    >
                      Disconnect folder
                    </button>
                  </>
                )}
              </nav>
            </section>
            <section className="card">
              <strong>Synced library · {library.length} files</strong>
              <p>
                Import a folder once. Liner keeps a local copy of timed .lrc
                files and matches by artist and title tags, Artist - Title.lrc
                or TIDAL track ID. Importing again replaces the library.
              </p>
              <nav>
                <label>
                  {busy
                    ? "Reading…"
                    : library.length
                      ? "Replace folder"
                      : "Import folder"}
                  <input
                    type="file"
                    multiple
                    disabled={busy}
                    ref={(el) => {
                      el?.setAttribute("webkitdirectory", "");
                    }}
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      if (files.length) void load(files);
                      e.target.value = "";
                    }}
                  />
                </label>
                {library.length > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void load([])}
                  >
                    Forget library
                  </button>
                )}
              </nav>
              {libraryError && <p role="alert">{libraryError}</p>}
            </section>
            <GeniusSettings account={account} />
          </form>
        </div>
      )}
      {track ? (
        <Session
          key={track.id || track.artist + track.title}
          track={track}
          library={available}
          timerClock={timerClock}
          revision={account.revision}
          connect={() => setSettings(true)}
        />
      ) : (
        <>
          <TvDisplay waiting={status} />
          <Mast status="Waiting · SONE" settings={() => setSettings(true)} />
          <p className="empty">{status}</p>
        </>
      )}
    </main>
  );
}
function Session({
  track,
  library,
  timerClock,
  revision,
  connect,
}: {
  track: Track;
  library: Library;
  timerClock: PlaybackClock;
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
  const synced = useSynced(track, matchFile, Boolean(manual));
  const source = manual || synced.source;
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
  const [hits, setHits] = useState<Song[]>([]),
    [song, setSong] = useState<Song>(),
    [notes, setNotes] = useState<Note[]>([]),
    [message, setMessage] = useState(""),
    [choose, setChoose] = useState(false),
    [retry, setRetry] = useState(0);
  const model = useMemo(() => reading(source ?? "", notes), [source, notes]);
  const query = songQuery(track);
  useEffect(() => {
    let live = true;
    setHits([]);
    setNotes([]);
    setSong(undefined);
    setChoose(false);
    setMessage("");
    if (revision === null) return;
    setMessage("Finding song…");
    const timer = setTimeout(async () => {
      try {
        const { found, match } = await searchSong(
          track,
          localStorage.getItem(key + ":match"),
          (q) => invoke<Song[]>("genius", { query: q }),
          () => live,
        );
        if (!live) return;
        setHits(found);
        setSong(match);
        setChoose(!match);
        setMessage(found.length ? "" : "No Genius match.");
      } catch (e) {
        if (live) setMessage(String(e));
      }
    }, 800);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, track.artist, track.title, revision, retry]);
  useEffect(() => {
    let live = true;
    setNotes([]);
    if (song && revision !== null) {
      setMessage("Loading annotations…");
      invoke<Note[]>("genius", { song: song.id })
        .then((result) => {
          if (live) {
            setNotes(result);
            setMessage(result.length ? "" : "No annotations yet.");
          }
        })
        .catch((e) => {
          if (live) setMessage(String(e));
        });
    }
    return () => {
      live = false;
    };
  }, [song, revision]);
  async function seek(at: number) {
    setProblem("");
    try {
      await invoke("seek", {
        trackId: track.id,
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
    <>
      <Mast
        status={track.playing ? "Playing · SONE" : "Paused · SONE"}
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
          position={timerClock.read(performance.now())}
          key={song?.id}
          id={song?.id}
          revision={revision}
          track={track}
        />
        <TrackOptions>
          {" "}
          <nav className="actions utility">
            <label className="ghost">
              <FilePlus />
              {source ? "Replace LRC" : "Add LRC"}
              <input
                type="file"
                accept=".lrc"
                onChange={(e) => {
                  attach(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            {manual && (
              <button
                onClick={() => {
                  localStorage.removeItem(key);
                  setSource("");
                  adjust(0);
                }}
              >
                Remove
              </button>
            )}
            {revision === null ? (
              <button className="ghost" data-close onClick={connect}>
                Connect Genius
              </button>
            ) : (
              hits.length > 0 && (
                <button className="ghost" onClick={() => setChoose(!choose)}>
                  {song ? "Change match" : "Choose song"}
                </button>
              )
            )}
          </nav>
          {choose && hits.length > 0 && (
            <aside>
              {hits.map((h) => (
                <button
                  key={h.id}
                  onClick={() => {
                    setSong(h);
                    setChoose(false);
                    localStorage.setItem(key + ":match", String(h.id));
                  }}
                >
                  {h.title} · {h.artist}
                </button>
              ))}
            </aside>
          )}
          <ReadingControls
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
      {problem && <p role="alert">{problem}</p>}
      {message && (
        <div className="bar">
          {message}
          {!message.endsWith("…") && (
            <button onClick={() => setRetry(retry + 1)}>Retry</button>
          )}
        </div>
      )}
      <TvDisplay
        key={"tv:" + source}
        track={track}
        model={model}
        position={timerClock.read(performance.now())}
        offset={offset}
        message={message}
      />
      <Reader
        key={source || "empty"}
        reading={model}
        allNotes={model.ordered.length > 0 && (!source || mode === "all")}
        position={timerClock.read(performance.now()) - offset}
        seek={seek}
        offset={offset}
      >
        {synced.state === "loading" && !source ? (
          <div className="lines" aria-busy="true">
            <div className="skeleton" aria-label="Looking up synced lyrics">
              {[92, 68, 84, 55, 78].map((w) => (
                <i key={w} style={{ width: w + "%" }} />
              ))}
            </div>
          </div>
        ) : source || notes.length ? null : (
          <section className="empty">
            {!source && (
              <>
                <h2>No synced lyrics yet</h2>
                <p>
                  {synced.state === "loading"
                    ? "Looking up synced lyrics…"
                    : synced.state === "error"
                      ? synced.message
                      : "No synced lyrics are available for this track from LRCLIB or your connected folder. You can still read the annotations below, or add this track’s .lrc file."}
                  {revision === null && " Connect Genius to load annotations."}
                </p>
                {synced.state === "error" && (
                  <button onClick={synced.retry}>Retry lyrics</button>
                )}
                <button onClick={connect}>Library settings</button>
              </>
            )}
          </section>
        )}
      </Reader>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <TvProvider>
    <App />
  </TvProvider>,
);
