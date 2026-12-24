import { NowPlaying } from "./NowPlaying.tsx";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useLayoutEffect, useState, useRef } from "react";
import { normalize, type Track } from "./timing.ts";

type Details = {
  description?: string;
  albumId?: number;
  albumName?: string;
  date?: string;
  artist?: string;
  name?: string;
};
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
export function Insights({
  track,
  position,
  revision,
  id,
}: {
  track: Track;
  position: number;
  revision: number | null;
  id?: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [song, setSong] = useState<Details>(),
    [album, setAlbum] = useState<Details>();
  const idle =
    revision === null
      ? "Connect Genius in Settings for summaries."
      : !id
        ? "A matching Genius entry is needed."
        : "Loading…";
  const [songStatus, setSongStatus] = useState(idle),
    [albumStatus, setAlbumStatus] = useState(idle);
  useEffect(() => {
    let live = true;
    setSong(undefined);
    setAlbum(undefined);
    setSongStatus(idle);
    setAlbumStatus(idle);
    if (!id || revision === null) return;
    async function load() {
      try {
        const data = await invoke<Details>("genius", { overview: id });
        if (!live) return;
        setSong(data);
        setSongStatus("No song description on Genius.");
        if (
          !data.albumId ||
          (track.album &&
            data.albumName &&
            normalize(track.album) !== normalize(data.albumName))
        ) {
          setAlbumStatus("No matching album on Genius.");
          return;
        }
        const record = await invoke<Details>("genius", {
          album: data.albumId,
        });
        if (!live) return;
        if (
          track.album &&
          record.name &&
          normalize(track.album) !== normalize(record.name)
        ) {
          setAlbumStatus("No matching album on Genius.");
          return;
        }
        setAlbum(record);
        setAlbumStatus("No album description on Genius.");
      } catch {
        if (live) {
          setSongStatus((status) =>
            status === "Loading…" ? "Song details unavailable." : status,
          );
          setAlbumStatus("Album details unavailable.");
        }
      }
    }
    void load();
    return () => {
      live = false;
    };
  }, [id, revision, track.album, idle]);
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
          </div>
        </dialog>
      </div>
    </>
  );
}
