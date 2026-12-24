import { useMemo, useRef, useState } from "react";
import { FootnoteLink } from "./FootnoteLink.tsx";
import { LocateFixed, Pin, AudioLines } from "lucide-react";
import { align, parseLrc, type Note } from "./timing.ts";

import { scrollHandlers, useFollow } from "./useFollow.ts";
function Annotation({
  highlighted,
  pinned,
  at,
  number,
  note,
  open,
}: {
  highlighted: boolean;
  pinned: boolean;
  at?: number;
  number: number;
  note: Note;
  open: (url: string) => void;
}) {
  return (
    <article
      className={pinned ? "note pinned" : "note"}
      aria-current={highlighted ? "true" : undefined}
    >
      <header>
        <span className="reference" aria-label={"Footnote " + number}>
          {number}
        </span>
        {at !== undefined && <time>{stamp(at)}</time>}
        {pinned && (
          <strong className="pin-label">
            <Pin aria-hidden="true" /> Pinned
          </strong>
        )}
        {highlighted && (
          <strong className="live-label">
            <AudioLines aria-hidden="true" /> Live
          </strong>
        )}
        <span className="by">{note.author || "Genius community"}</span>
        {note.url && <button onClick={() => open(note.url)}>Genius ↗</button>}
      </header>
      <div className="body">{note.body}</div>
    </article>
  );
}

function stamp(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
function verseClass(
  live: boolean,
  linked: boolean,
  active: boolean,
  pinned: boolean,
) {
  return [
    "row",
    live ? "live" : "",
    linked ? "linked" : "",
    active ? "active" : "",
    pinned ? "pinned" : "",
  ].join(" ");
}
function notesFor(aligned: Note[][], index: number) {
  return aligned[index] ?? [];
}
function targetIndex(active: number, selected: Note[]) {
  return active < 0 ? -1 : selected[0]?.id;
}
export function Reader({
  source,
  position,
  notes,
  open,
  children,
  allNotes,
}: {
  allNotes: boolean;
  source: string;
  position: number;
  notes: Note[];
  children?: React.ReactNode;
  open: (url: string) => void;
}) {
  const lines = useMemo(() => parseLrc(source), [source]);
  const aligned = useMemo(() => align(lines, notes), [lines, notes]);
  // Number by first appearance, not Genius API order. Repeated passages reuse the same number.
  const ordered = useMemo(
    () =>
      Array.from(
        new Map([...aligned.flat(), ...notes].map((n) => [n.id, n])).values(),
      ),
    [aligned, notes],
  );
  const numbers = useMemo(
    () => new Map(ordered.map((n, i) => [n.id, i + 1])),
    [ordered],
  );
  const [locked, setLocked] = useState<number | null>(null);
  const current = lines.findLastIndex((l) => l.at <= position);
  const active = locked ?? current;
  const [readingLyrics, setReadingLyrics] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const selected = notesFor(aligned, active);
  const liveNotes = notesFor(aligned, current);
  const pinned = locked !== null;
  function resume() {
    setLocked(null);
    setBrowsing(false);
    setReadingLyrics(false);
  }
  function pin(i: number) {
    resume();
    if (i !== locked) setLocked(i);
  }
  const container = useRef<HTMLElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const split = !allNotes && ordered.length > 0;
  const starts = useMemo(() => {
    const map = new Map<number, number>();
    aligned.forEach((row, i) =>
      row.forEach((n) => {
        if (!map.has(n.id)) map.set(n.id, lines[i].at);
      }),
    );
    return map;
  }, [aligned, lines]);
  useFollow(container, ".active", active, readingLyrics || allNotes, aligned);
  useFollow(
    rail,
    pinned ? ".note.pinned header" : ".note[aria-current] header",
    targetIndex(active, selected),
    browsing || !split,
    aligned,
  );
  return (
    <>
      <div className={split ? "spread" : "spread single"}>
        {children ??
          (!allNotes && (
            <section
              ref={container}
              className="lines"
              aria-label="Lyrics"
              tabIndex={0}
              {...scrollHandlers(() => setReadingLyrics(true))}
            >
              <div className="verse">
                {lines.map((line, i) => {
                  const live = i === current;
                  const linked = aligned[i].some((note) =>
                    selected.includes(note),
                  );
                  const distance = Math.min(Math.abs(i - active), 6);
                  return (
                    <div
                      key={i}
                      data-line={i}
                      className={verseClass(
                        live,
                        linked,
                        i === active,
                        i === locked,
                      )}
                      style={
                        {
                          "--d": distance,
                        } as React.CSSProperties
                      }
                    >
                      <button
                        className="line"
                        aria-current={live ? "true" : undefined}
                        aria-pressed={i === locked}
                        onClick={() => pin(i)}
                      >
                        {i === locked && (
                          <Pin className="line-pin" aria-hidden="true" />
                        )}
                        <span>{line.text || "♪"}</span>
                        {aligned[i].map((note) => (
                          <sup
                            className="mark"
                            key={note.id}
                            aria-label={"Footnote " + numbers.get(note.id)}
                          >
                            {numbers.get(note.id)}
                          </sup>
                        ))}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        {split && selected.length > 0 && (
          <FootnoteLink pinned={pinned} line={active} key={selected[0].id} />
        )}
        {ordered.length > 0 && (
          <div
            className="insights"
            role="complementary"
            aria-label="Song insights"
            ref={rail}
            tabIndex={0}
            {...scrollHandlers(() => setBrowsing(split))}
          >
            <div className="notes">
              {ordered.map((note, index) => (
                <Annotation
                  key={note.id}
                  number={index + 1}
                  highlighted={liveNotes.includes(note)}
                  pinned={pinned && selected.includes(note)}
                  at={starts.get(note.id)}
                  note={note}
                  open={open}
                />
              ))}
            </div>
          </div>
        )}
      </div>
      <ReadingStatus
        pinnedAt={locked === null ? null : lines[locked].at}
        browsing={readingLyrics || browsing}
        resume={resume}
      />
    </>
  );
}
function ReadingStatus({
  pinnedAt,
  browsing,
  resume,
}: {
  pinnedAt: number | null;
  browsing: boolean;
  resume: () => void;
}) {
  if (pinnedAt === null && !browsing) return null;
  return (
    <footer className="reading-status">
      {pinnedAt !== null ? (
        <strong className="pin-label">
          <Pin />
          Pinned at {stamp(pinnedAt)}
        </strong>
      ) : (
        <span>Browsing</span>
      )}
      <button onClick={resume}>
        <LocateFixed /> Resume live
      </button>
    </footer>
  );
}
