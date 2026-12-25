import { useEffect, useState } from "react";
import { type Song, type Track } from "./timing.ts";
import { songQuery } from "./songSearch.ts";

type Call = <T>(action: string, value?: string | number) => Promise<T>;
type Playing = Track & { app: string };

/**
 * Offers to open the song another app is playing. Only the song details from media
 * sessions are read, after the person allows notification access.
 */
export function PlayingOffer({
  call,
  onOpen,
  connected,
}: {
  call: Call;
  onOpen: (track: Playing) => void;
  connected: boolean;
}) {
  const [access, setAccess] = useState<boolean | null>(null);
  const [track, setTrack] = useState<Playing | null>(null);
  const [message, setMessage] = useState("");
  const [later, setLater] = useState(
    () => localStorage.getItem("liner.nowplaying") === "later",
  );
  useEffect(() => {
    let generation = 0,
      timer: number;
    async function refresh() {
      clearTimeout(timer);
      const request = ++generation;
      if (document.hidden) return;
      try {
        const allowed = await call<boolean>("now_playing_enabled");
        if (generation !== request) return;
        setAccess(allowed);
        if (!allowed) {
          setTrack(null);
          setMessage("");
          return;
        }
        const current = await call<Playing | null>("now_playing");
        if (generation !== request) return;
        setTrack(current);
        setMessage(
          current ? "" : "No song available. Start playback in your music app.",
        );
      } catch {
        if (generation !== request) return;
        setTrack(null);
        setMessage(
          "Can't read playback yet. Check notification access for Liner now playing.",
        );
      }
      timer = window.setTimeout(refresh, 1000);
    }
    function unavailable() {
      setMessage(
        "Open Notification access in Android Settings and choose Liner now playing.",
      );
    }
    window.addEventListener("liner-settings-unavailable", unavailable);
    window.addEventListener("liner-resume", refresh);
    document.addEventListener("visibilitychange", refresh);
    void refresh();
    return () => {
      generation++;
      clearTimeout(timer);
      window.removeEventListener("liner-settings-unavailable", unavailable);
      window.removeEventListener("liner-resume", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [call]);
  if (access === false && !later)
    return (
      <section className="now-playing" aria-label="Follow playing music">
        <p>
          To see the current song here, grant notification access to Liner now
          playing. Liner reads song details from the player, not your
          notifications. It doesn't send alerts.
        </p>
        {message && <p role="status">{message}</p>}
        <nav>
          <button
            type="button"
            onClick={() => window.LinerAndroid.listenerSettings()}
          >
            Allow
          </button>
          <button
            type="button"
            onClick={() => {
              localStorage.setItem("liner.nowplaying", "later");
              setLater(true);
            }}
          >
            Not now
          </button>
        </nav>
      </section>
    );
  if (!track?.title) return message ? <p role="status">{message}</p> : null;
  return (
    <section className="now-playing" aria-live="polite">
      <p>
        <small>
          {track.app || "Player"} · {track.playing ? "Playing" : "Paused"}
        </small>
        {track.title}
        {track.artist && " · " + track.artist}
      </p>
      <button
        type="button"
        onClick={() =>
          onOpen({ ...track, title: track.title, artist: track.artist || "" })
        }
      >
        {connected ? "Open this song" : "Connect Genius to open this song"}
      </button>
    </section>
  );
}

/** Search Genius for the playing song and open it when the match is clear. */
export async function matchPlaying(
  track: Playing,
  search: (query: string) => Promise<Song[]>,
): Promise<{ song?: Song; hits: Song[] }> {
  const hits = await search(songQuery({ ...track, id: "" }));
  const first = hits[0];
  const artist = track.artist
    .split(/[,、&]/)[0]
    .trim()
    .toLowerCase();
  if (
    first &&
    (hits.length === 1 || first.artist.toLowerCase().includes(artist))
  )
    return { song: first, hits };
  return { hits };
}
