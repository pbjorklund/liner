import { useRef } from "react";
import { AlbumLinks } from "./AlbumLinks.tsx";
import { loadArt, launchAlbum } from "./readerBridge.ts";

export function ReaderAlbum({
  title,
  artist,
  id,
  details,
  pending,
  retry,
}: {
  title: string;
  artist: string;
  id?: number;
  details?: { description?: string };
  pending?: boolean;
  retry?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  if (!title && !id) return null;
  return (
    <>
      <button onClick={() => dialog.current?.showModal()}>
        About the album
      </button>
      <dialog ref={dialog} aria-label="About the album">
        <div className="album-content">
          <button
            className="close-album"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
          <h2>{title || "Unknown album"}</h2>
          {id && (
            <p className="body">
              {details
                ? details.description || "No description available."
                : pending
                  ? "Loading…"
                  : "No saved album description."}
            </p>
          )}
          {id && !details && !pending && retry && (
            <button onClick={retry}>Retry album details</button>
          )}
          <AlbumLinks
            artist={artist}
            album={title}
            request={loadArt}
            launch={launchAlbum}
          />
        </div>
      </dialog>
    </>
  );
}
