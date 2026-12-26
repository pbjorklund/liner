import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from "lucide-react";
import {
  artworkError,
  largeCover,
  releases,
  scanPages,
  type Edition,
  type RequestArt,
  type Page,
} from "./artwork.ts";
import "./cover.css";

const desktop: RequestArt = (action, value) =>
  invoke("artwork", { action, value });
type Props = {
  src: string;
  artist: string;
  album: string;
  request?: RequestArt;
};
function useScans(
  artist: string,
  album: string,
  request: RequestArt,
  active: boolean,
) {
  const [reload, setReload] = useState(0);
  const [manual, setManual] = useState(false);
  const [editions, setEditions] = useState<Edition[]>([]),
    [id, setId] = useState(""),
    [pages, setPages] = useState<Page[]>([]),
    [status, setStatus] = useState(""),
    [partial, setPartial] = useState(""),
    [failed, setFailed] = useState(false),
    [attempt, retry] = useState(0);
  useEffect(() => {
    if (!active || manual) return;
    let live = true;
    setStatus("Looking for physical editions…");
    setPartial("");
    setFailed(false);
    releases(request, artist, album, (error) => {
      if (live)
        setPartial(artworkError(error) + " Showing the editions found so far.");
    })
      .then((rows) => {
        if (!live) return;
        setEditions(rows);
        setId(rows[0]?.id ?? "");
        if (!rows.length) setStatus("No matching scans found.");
      })
      .catch((error) => {
        if (!live) return;
        setFailed(true);
        setStatus(artworkError(error));
      });
    return () => {
      live = false;
    };
  }, [artist, album, request, active, attempt, manual]);
  useEffect(() => {
    if (!id || !active) return;
    let live = true;
    setStatus("Loading artwork…");
    setFailed(false);
    request("images", id)
      .then((data) => {
        if (!live) return;
        const images = scanPages(data);
        setPages(images);
        setStatus(
          images.length
            ? "Cover Art Archive"
            : "No approved scans for this edition.",
        );
      })
      .catch((error) => {
        if (!live) return;
        setFailed(true);
        setStatus(artworkError(error, true));
      });
    return () => {
      live = false;
    };
  }, [id, reload, active, request]);
  function choose(value: string) {
    setPages([]);
    setId(value);
  }
  return {
    id,
    editions,
    pages,
    status,
    manual,
    partial,
    failed,
    choose,
    direct: (value: string) => {
      setManual(true);
      setPartial("");
      if (value === id) setReload((n) => n + 1);
      choose(value);
    },
    again: () => {
      setManual(false);
      choose("");
      retry((n) => n + 1);
    },
    retryScans: () => setReload((n) => n + 1),
  };
}
function ScanStatus({
  scans,
  reset,
}: {
  scans: ReturnType<typeof useScans>;
  reset: () => void;
}) {
  return (
    <>
      <small role="status">
        {scans.partial && <>{scans.partial} </>}
        {scans.status}
      </small>
      {scans.failed && (
        <button
          onClick={() => {
            reset();
            if (scans.id) scans.retryScans();
            else scans.again();
          }}
        >
          Retry
        </button>
      )}
      {(scans.manual || scans.partial) && (
        <button
          onClick={() => {
            reset();
            scans.again();
          }}
        >
          Search editions
        </button>
      )}
    </>
  );
}
function EditionLink({ select }: { select: (id: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState(false);
  if (!editing)
    return <button onClick={() => setEditing(true)}>Release link</button>;
  return (
    <form
      className="edition-link"
      onSubmit={(event) => {
        event.preventDefault();
        const url = String(
          new FormData(event.currentTarget).get("release"),
        ).trim();
        const match =
          /^(?:https:\/\/musicbrainz\.org\/release\/)?([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\/cover-art)?\/?$/i.exec(
            url,
          );
        if (!match) {
          setError(true);
          return;
        }
        select(match[1].toLowerCase());
        setEditing(false);
        setError(false);
      }}
    >
      <input
        name="release"
        aria-label="MusicBrainz release URL"
        placeholder="MusicBrainz release URL or ID"
        required
      />
      <button>Load</button>
      <button type="button" onClick={() => setEditing(false)}>
        Cancel
      </button>
      {error && (
        <span role="alert">
          Use a MusicBrainz release URL, not a release group.
        </span>
      )}
    </form>
  );
}
function Picture({
  page,
  zoom,
  change,
}: {
  page: Page;
  zoom: boolean;
  change: () => void;
}) {
  const [url, setUrl] = useState(page.src);
  if (!url)
    return <p role="status">Image unavailable. Try another page or edition.</p>;
  return (
    <button
      className="picture"
      onClick={change}
      aria-label={zoom ? "Fit image" : "Zoom image"}
    >
      <img
        src={url}
        referrerPolicy="no-referrer"
        alt={page.label}
        onError={() => setUrl(url === page.src ? (page.fallback ?? "") : "")}
      />
    </button>
  );
}
export function Cover({ src, artist, album, request = desktop }: Props) {
  const dialog = useRef<HTMLDialogElement>(null),
    swipe = useRef<number | null>(null);
  const [active, setActive] = useState(false),
    [zoom, setZoom] = useState(false),
    [index, setIndex] = useState(0),
    [files, setFiles] = useState<Page[]>([]);
  const scans = useScans(artist, album, request, active);
  const pages = [
    { src: largeCover(src), label: "Cover", fallback: src },
    ...files,
    ...scans.pages,
  ];
  const page = pages[index] ?? pages[0];
  const previous = index > 0,
    next = index < pages.length - 1;
  function go(i: number) {
    setIndex(Math.max(0, Math.min(pages.length - 1, i)));
    setZoom(false);
  }
  function toggle() {
    setZoom((v) => !v);
  }
  useEffect(
    () => () => {
      for (const p of files) URL.revokeObjectURL(p.src);
    },
    [files],
  );
  function add(images: FileList | null) {
    const selected = Array.from(images ?? [])
      .filter((file) => /^image\/(png|jpeg|webp)$/.test(file.type))
      .sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true }),
      );
    if (!selected.length) return;
    setFiles(
      selected.map((file) => ({
        src: URL.createObjectURL(file),
        label: file.name,
      })),
    );
    setIndex(1);
    setZoom(false);
  }
  return (
    <>
      <button
        className="show-art"
        aria-label="View album artwork"
        title="Find scans by artist and album on MusicBrainz and Cover Art Archive"
        onClick={() => {
          setActive(true);
          go(0);
          dialog.current?.showModal();
        }}
      >
        <img className="cover" src={src} alt={album} />
      </button>
      <dialog
        className="gallery"
        aria-label="Album artwork"
        ref={dialog}
        onKeyDown={(e) => {
          if (
            e.target instanceof HTMLSelectElement ||
            e.target instanceof HTMLInputElement
          )
            return;
          if (e.key === "ArrowRight") go(index + 1);
          if (e.key === "ArrowLeft") go(index - 1);
        }}
      >
        {active && (
          <div className="gallery-layout">
            <header>
              <strong>{album || artist}</strong>
              <button
                aria-label={zoom ? "Fit to window" : "Actual size"}
                onClick={toggle}
              >
                {zoom ? <ZoomOut /> : <ZoomIn />}
              </button>
              <button
                aria-label="Close artwork"
                onClick={() => dialog.current?.close()}
              >
                <X />
              </button>
            </header>
            <div
              className={zoom ? "canvas zoom" : "canvas"}
              key={page.src + zoom}
              onTouchStart={(e) =>
                (swipe.current =
                  e.touches.length === 1 ? e.touches[0].clientX : null)
              }
              onTouchEnd={(e) => {
                if (zoom || swipe.current === null) return;
                const delta = e.changedTouches[0].clientX - swipe.current;
                if (Math.abs(delta) > 50) go(index + (delta < 0 ? 1 : -1));
                swipe.current = null;
              }}
            >
              <Picture key={page.src} page={page} zoom={zoom} change={toggle} />
            </div>
            <nav aria-label="Artwork pages">
              <button
                disabled={!previous}
                aria-label="Previous artwork"
                onClick={() => go(index - 1)}
              >
                <ChevronLeft />
              </button>
              <span aria-live="polite">
                {index + 1} / {pages.length} · {page.label}
              </span>
              <button
                disabled={!next}
                aria-label="Next artwork"
                onClick={() => go(index + 1)}
              >
                <ChevronRight />
              </button>
            </nav>
            <footer>
              {!scans.manual && scans.editions.length > 0 && (
                <select
                  aria-label="Physical edition"
                  value={scans.id}
                  onChange={(e) => {
                    go(0);
                    scans.choose(e.target.value);
                  }}
                >
                  {scans.editions.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.label}
                    </option>
                  ))}
                </select>
              )}
              <ScanStatus scans={scans} reset={() => go(0)} />
              <EditionLink
                select={(id) => {
                  go(0);
                  scans.direct(id);
                }}
              />
              <label>
                {files.length ? "Replace scans" : "Add scans"}
                <input
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    add(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            </footer>
          </div>
        )}
      </dialog>
    </>
  );
}
