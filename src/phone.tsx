import { Cover } from "./Cover.tsx";
import { useGuide, SetupGuide } from "./SetupGuide.tsx";
import { invoke } from "@tauri-apps/api/core";
import { ReleaseDate } from "./ReleaseDate.tsx";
import { useState, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Mast } from "./Mast.tsx";
import "./style.css";
import { PhoneReader } from "./MobileReader.tsx";
import { useTimedLyrics, type Lookup } from "./useSynced.ts";
import { cachedSongs } from "./lyricsCache.ts";
import { type Note, type Song } from "./timing.ts";

declare global {
  interface Window {
    LinerAndroid: {
      request: (id: number, action: string, value: string) => void;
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
    case "connected":
      return invoke("has_token");
    case "save":
      await invoke("set_secret", { value });
      return Boolean(value) as T;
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
    window.LinerAndroid.request(id, action, String(value));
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
function SongCover({ info, song }: { info?: Details; song: Song }) {
  if (!info?.cover) return null;
  return (
    <Cover
      src={info.cover}
      artist={info.albumArtist || song.artist}
      album={info.albumName || song.title}
      request={loadArt}
    />
  );
}
function useSongLyrics(song: Song, info: Details | undefined, source: string) {
  const result = useTimedLyrics(
    JSON.stringify(["genius", song.id, song.artist, song.title]),
    {
      title: song.title,
      artist: song.artist,
      album: info?.albumName ?? "",
      duration: info?.duration ?? 0,
    },
    source ? "off" : info ? "search" : "cache",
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
  source,
  update,
}: {
  song: Song;
  source: string;
  update: (text: string) => void;
}) {
  const [notes, setNotes] = useState<Note[]>([]),
    [info, setInfo] = useState<Details>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true),
    [attempt, retry] = useState(0);
  const [fileError, setFileError] = useState("");
  const lyrics = useSongLyrics(song, info, source);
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
      <SongCover info={info} song={song} />
      <h1>{song.title}</h1>
      <p>
        {song.artist}
        <ReleaseDate date={info?.date} />
      </p>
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
      <PhoneReader source={lyrics.source} notes={notes} />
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
function Phone() {
  const [source, setSource] = useState("");
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false),
    [settings, setSettings] = useState(false),
    [query, setQuery] = useState(""),
    [hits, setHits] = useState<Song[]>([]),
    [song, setSong] = useState<Song>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const guide = useGuide(ready, connected);
  useEffect(() => {
    call<boolean>("connected")
      .then((v) => {
        setConnected(v);
        setReady(true);
      })
      .catch((e) => {
        setError(String(e));
        setSettings(true);
        setReady(true);
      });
  }, []);
  async function save(value: string) {
    setBusy(true);
    setError("");
    try {
      const ok = await call<boolean>("save", value);
      setConnected(ok);
      setSettings(!ok);
      setSong(undefined);
      setHits([]);
      return ok;
    } catch (e) {
      setError(String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function search() {
    if (!query.trim()) return;
    setError("");
    setBusy(true);
    setHits([]);
    try {
      const results = await call<Song[]>("search", query.trim());
      setHits(results);
      if (!results.length)
        setError("No matches. Try the title and primary artist.");
    } catch (e) {
      const saved = await cachedSongs(query).catch(() => []);
      setHits(saved);
      setError(
        saved.length ? "Genius unavailable. Showing saved lyrics." : String(e),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="phone">
      <SetupGuide
        phone
        guide={guide}
        connected={connected}
        save={save}
        error={error}
        openClients={async () => open("https://genius.com/api-clients")}
      />
      <Mast
        status="Reader"
        settings={() => setSettings(!settings)}
        genius={
          settings
            ? () => open("https://genius.com/api-clients")
            : song
              ? () => open(song.url)
              : undefined
        }
        linkTitle={
          settings ? "Get a Genius client token" : "Open song on Genius"
        }
      />
      {settings && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const token = String(
              new FormData(e.currentTarget).get("token"),
            ).trim();
            if (token) void save(token);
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
          <h2>Genius connection</h2>
          <p>
            Your token is encrypted on this device. Liner checks LRCLIB for
            timed lyrics when you select a song. Your own files stay on this
            device.
          </p>
          <p>Use Genius ↗ above to get a client token.</p>
          <input
            name="token"
            type="password"
            placeholder="Genius client access token"
            autoComplete="off"
            required
          />
          <nav>
            <button disabled={busy}>Save</button>
            {connected && (
              <button type="button" disabled={busy} onClick={() => save("")}>
                Disconnect
              </button>
            )}
          </nav>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {connected && !song && (
        <>
          <form
            className="search"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Song or artist"
              required
            />
            <button disabled={busy}>{busy ? "Searching…" : "Search"}</button>
          </form>
          <div className="results">
            {hits.map((hit) => (
              <button
                key={hit.id}
                onClick={() => {
                  setSong(hit);
                  setError("");
                  window.scrollTo(0, 0);
                }}
              >
                {hit.title} · {hit.artist}
              </button>
            ))}
          </div>
        </>
      )}
      {song ? (
        <>
          <button
            onClick={() => {
              setSong(undefined);
              setError("");
            }}
          >
            ← Search results
          </button>
          <SongPage
            key={song.id}
            song={song}
            source={source}
            update={setSource}
          />
        </>
      ) : (
        <LocalReader
          text={source}
          setText={(text) => {
            setSource(text);
            if (text) setSettings(false);
          }}
        />
      )}
    </main>
  );
}
function LocalReader({
  text,
  setText,
}: {
  text: string;
  setText: (v: string) => void;
}) {
  const [error, setError] = useState("");
  return (
    <>
      <LocalFile source={text} update={setText} error={setError} />
      {error && <p role="alert">{error}</p>}
      <PhoneReader source={text} notes={[]} />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Phone />);
