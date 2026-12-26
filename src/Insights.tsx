import { AlbumLinks } from "./AlbumLinks.tsx";
import { NowPlaying } from "./NowPlaying.tsx";
import { useLayoutEffect, useState, useRef } from "react";
import { normalize, type Track } from "./timing.ts";
import type { Details, SongContext } from "./contextCache.ts";

function SongPreview({ description }: { description: string }) {
  const preview = useRef<HTMLParagraphElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [clipped, setClipped] = useState(false);
  const first = description.split(/\n\s*\n/)[0];
  useLayoutEffect(() => {
    const node = preview.current!;
    const measure = () => setClipped(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [first]);
  return (
    <>
      <p className="song-preview" ref={preview}>
        {first}
      </p>
      {(clipped || first !== description) && (
        <>
          <button
            className="read-more"
            aria-haspopup="dialog"
            onClick={() => dialog.current?.showModal()}
          >
            Read more
          </button>
          <dialog
            aria-label="About the song"
            ref={dialog}
            onClick={(e) => {
              if (e.target === e.currentTarget) dialog.current?.close();
            }}
          >
            <div className="album-content">
              <button
                className="close-album"
                onClick={() => dialog.current?.close()}
              >
                Close
              </button>
              <h2>About the song</h2>
              <div className="body">{description}</div>
            </div>
          </dialog>
        </>
      )}
    </>
  );
}
function Summary({
  label,
  title,
  details,
  fallback,
}: {
  label: string;
  title: string;
  details?: Details;
  fallback: string;
}) {
  const body = details?.description?.trim();
  return (
    <section className="summary">
      <header>
        <span>{label}</span>
      </header>
      {title && <h2>{title}</h2>}
      {title && details?.date && (
        <small>
          {[details.artist, details.date].filter(Boolean).join(" · ")}
        </small>
      )}
      {body && body !== "?" && body !== "…" ? (
        title ? (
          <p>{body}</p>
        ) : (
          <SongPreview description={body} />
        )
      ) : (
        <small>{fallback}</small>
      )}
    </section>
  );
}
function albumArtist(track: Track, song?: Details) {
  if (track.albumArtist) return track.albumArtist;
  if (
    track.album &&
    normalize(track.album) !== normalize(song?.albumName || "")
  )
    return track.artist;
  return song?.albumArtist || track.artist;
}
function Links({ track, context }: { track: Track; context?: SongContext }) {
  return (
    <AlbumLinks
      artist={albumArtist(track, context?.summary)}
      album={
        track.album || context?.summary?.albumName || context?.album?.name || ""
      }
    />
  );
}
export function Insights({
  track,
  position,
  revision,
  context,
}: {
  track: Track;
  position?: number;
  revision: number | null;
  context?: SongContext;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const song = context?.summary;
  const album = context?.album;
  const idle =
    revision === null
      ? "Connect Genius in Settings for summaries."
      : !context
        ? "A matching Genius entry is needed."
        : "Song details unavailable.";
  const songStatus = song ? "No song description on Genius." : idle;
  const albumStatus = album
    ? "No album description on Genius."
    : song
      ? "No matching album on Genius."
      : idle;
  return (
    <>
      <NowPlaying track={track} position={position} songDate={song?.date} />
      <div className="song-about">
        <Summary
          label="About the song"
          title=""
          details={song}
          fallback={songStatus}
        />
        <button
          className="album-button"
          aria-haspopup="dialog"
          onClick={() => dialog.current?.showModal()}
        >
          About the album
        </button>
        <dialog
          ref={dialog}
          aria-label="About the album"
          onClick={(event) => {
            if (event.target === event.currentTarget) dialog.current?.close();
          }}
        >
          <div className="album-content">
            <button
              className="close-album"
              onClick={() => dialog.current?.close()}
            >
              Close
            </button>
            <Summary
              label="About the album"
              title={track.album || album?.name || "Unknown album"}
              details={album}
              fallback={albumStatus}
            />
            <Links track={track} context={context} />
          </div>
        </dialog>
      </div>
    </>
  );
}
