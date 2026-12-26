import { useState } from "react";
import { ReaderAlbum } from "./ReaderAlbum.tsx";
import type { Playback, Playing } from "./useAndroidPlayback.ts";
import type { usePhoneSearch } from "./usePhoneSearch.ts";

type Search = ReturnType<typeof usePhoneSearch>;

export function SearchForm({ search }: { search: Search }) {
  const busy = search.busy && !search.live;
  return (
    <>
      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault();
          void search.submit();
        }}
      >
        <input
          type="search"
          value={search.query}
          onChange={(e) => search.edit(e.target.value)}
          placeholder="Song or artist"
          aria-label="Song or artist"
          required
        />
        <button disabled={busy}>{busy ? "Searching…" : "Search"}</button>
      </form>
      <div className="results">
        {search.hits.map((hit) => (
          <button key={hit.id} onClick={() => search.select(hit)}>
            {hit.title} · {hit.artist}
          </button>
        ))}
      </div>
    </>
  );
}

function clock(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

export function PlaybackTime({
  track,
  position,
}: {
  track: Playing;
  position?: number;
}) {
  if (position === undefined) return null;
  return (
    <div className="time">
      <span>{clock(position)}</span>
      {track.duration > 0 && (
        <>
          <div>
            <i style={{ width: (100 * position) / track.duration + "%" }} />
          </div>
          <span>{clock(track.duration)}</span>
        </>
      )}
    </div>
  );
}

function AskAccess({
  message,
  later,
}: {
  message?: string;
  later: () => void;
}) {
  return (
    <section className="now-playing" aria-label="Follow playing music">
      <p>
        To follow songs automatically, grant notification access to Liner now
        playing. Liner reads song details from your player, not your
        notifications. It doesn't send alerts.
      </p>
      <p>
        With Genius connected, Liner sends the title and artist to Genius for
        notes and to LRCLIB for timed lyrics. LRCLIB also gets the album and
        duration when available.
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
            later();
          }}
        >
          Not now
        </button>
      </nav>
    </section>
  );
}

export function PlayingOffer({
  playback: { track, access, message },
  connected,
  matching,
  retry,
  follow,
  connect,
  position,
}: {
  playback: Playback;
  connected: boolean;
  matching: boolean;
  retry: boolean;
  follow: () => void;
  connect: () => void;
  position?: number;
}) {
  const [later, setLater] = useState(
    () => localStorage.getItem("liner.nowplaying") === "later",
  );
  if (access === false && !later)
    return <AskAccess message={message} later={() => setLater(true)} />;
  if (!track) return message ? <p role="status">{message}</p> : null;
  return (
    <section className="now-playing">
      {track.art && <img className="cover" alt="" src={track.art} />}
      <div aria-live="polite">
        <small>
          {track.app || "Player"} · {track.playing ? "Playing" : "Paused"}
        </small>
        <h1>{track.title}</h1>
        <p>{[track.artist, track.album].filter(Boolean).join(" · ")}</p>
      </div>
      <PlaybackTime track={track} position={position} />
      <ReaderAlbum
        key={track.key}
        title={track.album}
        artist={track.albumArtist || track.artist}
      />
      {!connected ? (
        <button type="button" onClick={connect}>
          Connect Genius
        </button>
      ) : matching ? (
        <p role="status">Finding this song on Genius…</p>
      ) : (
        <button type="button" onClick={follow}>
          {retry ? "Retry match" : "Follow this song"}
        </button>
      )}
    </section>
  );
}
