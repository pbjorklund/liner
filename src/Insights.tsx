import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, useRef } from "react";
import { normalize, type Track } from "./timing.ts";

type Details = {
  description?: string;
  url?: string;
  albumId?: number;
  albumName?: string;
  date?: string;
  artist?: string;
  name?: string;
};
function Summary({
  label,
  title,
  details,
  fallback,
  open,
}: {
  label: string;
  title: string;
  details?: Details;
  fallback: string;
  open: (url: string) => void;
}) {
  const description = details?.description?.trim();
  const body = title ? description : description?.split(/\n\s*\n/)[0];
  return (
    <section className="summary">
      <header>
        <span>{label}</span>
        {details?.url && (
          <button
            aria-label={label + " on Genius"}
            onClick={() => open(details.url!)}
          >
            Genius ↗
          </button>
        )}
      </header>
      {title && <h2>{title}</h2>}
      {title && details?.date && (
        <small>
          {[details.artist, details.date].filter(Boolean).join(" · ")}
        </small>
      )}
      {body && body !== "?" && body !== "…" ? (
        <p>{body}</p>
      ) : (
        <small>{fallback}</small>
      )}
    </section>
  );
}
export function Insights({
  track,
  revision,
  id,
  open,
}: {
  track: Track;
  revision: number | null;
  id?: number;
  open: (url: string) => void;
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
    <div className="song-about">
      <Summary
        label="About the song"
        title=""
        details={song}
        fallback={songStatus}
        open={open}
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
            open={open}
          />
        </div>
      </dialog>
    </div>
  );
}
