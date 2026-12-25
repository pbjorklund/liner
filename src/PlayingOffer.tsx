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
}: {
  call: Call;
  onOpen: (track: Playing) => void;
}) {
  const [access, setAccess] = useState<boolean | null>(null);
  const [track, setTrack] = useState<Playing | null>(null);
  const [later, setLater] = useState(
    () => localStorage.getItem("liner.nowplaying") === "later",
  );
  useEffect(() => {
    call<boolean>("now_playing_enabled")
      .then(setAccess)
      .catch(() => setAccess(false));
  }, [call]);
  useEffect(() => {
    if (!access) return;
    let stopped = false,
      timer: number;
    async function poll() {
      try {
        setTrack((await call<Playing | null>("now_playing")) ?? null);
      } catch {
        setTrack(null);
      }
      if (!stopped) timer = window.setTimeout(poll, 1000);
    }
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [access, call]);
  if (access === false && !later)
    return (
      <section className="now-playing" aria-label="Follow playing music">
        <p>
          Liner can see the song playing on this phone and offer to open it. It
          reads song details from the player, not your notifications.
        </p>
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
  if (!track?.title) return null;
  return (
    <section className="now-playing" aria-live="polite">
      <p>
        <small>{track.app || "Playing"}</small>
        {track.title}
        {track.artist && " · " + track.artist}
      </p>
      <button
        type="button"
        onClick={() =>
          onOpen({ ...track, title: track.title, artist: track.artist || "" })
        }
      >
        Open this song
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
