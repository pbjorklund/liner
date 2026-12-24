import { AnnotationBody } from "./AnnotationBody.tsx";
import { useMemo, useRef, useState } from "react";
import { MobileReader, useCompact } from "./MobileReader.tsx";
import { FootnoteLink } from "./FootnoteLink.tsx";
import { LocateFixed, Pin, AudioLines } from "lucide-react";
import { type Reading, passages, type Passage, type Note } from "./timing.ts";

import { scrollHandlers, useFollow } from "./useFollow.ts";
function Annotation({
  passage,
  showPassage,
  highlighted,
  pinned,
  at,
  number,
  note,
}: {
  passage?: Passage;
  showPassage: (p: Passage) => void;
  highlighted: boolean;
  pinned: boolean;
  at?: number;
  number: number;
  note: Note;
}) {
  return (
    <article
      className={pinned ? "note pinned" : "note"}
      data-navigable={passage ? true : undefined}
      onClick={(event) => {
        if (
          !passage ||
          (event.target as Element).closest("button") ||
          window.getSelection()?.isCollapsed === false
        )
          return;
        showPassage(passage);
      }}
      aria-current={highlighted ? "true" : undefined}
    >
      <header>
        {passage ? (
          <button
            className="reference"
            aria-label={"Show lyrics for footnote " + number}
            title="Show matching lyrics"
            onClick={() => showPassage(passage)}
          >
            {number}
          </button>
        ) : (
          <span className="reference" aria-label={"Footnote " + number}>
            {number}
          </span>
        )}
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
      </header>
      <AnnotationBody text={note.body} />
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
function contains(p: Passage, index: number) {
  return p.start <= index && index <= p.end;
}
function PassageMarks({
  spans,
  linked,
  locked,
  numbers,
  pin,
}: {
  spans: Passage[];
  linked: Passage[];
  locked: Passage | null;
  numbers: Map<number, number>;
  pin: (p: Passage) => void;
}) {
  return spans.map((p) => {
    const number = numbers.get(p.note.id);
    return (
      <div
        key={p.start + ":" + p.note.id}
        className={
          "passage-mark" +
          (linked.includes(p) ? " linked" : "") +
          (locked === p ? " pinned" : "")
        }
        data-note={p.note.id}
        data-multiline={p.end > p.start}
        style={{
          gridRow: p.start + 1 + " / " + (p.end + 2),
          // Implicit columns before the single explicit lyric column.
          gridColumn: -3 - p.lane,
        }}
      >
        <button
          className="mark"
          aria-label={"Footnote " + number}
          aria-pressed={locked === p}
          title="Pin or unpin annotation"
          onClick={() => pin(p)}
        >
          {number}
        </button>
      </div>
    );
  });
}
function usePassages(aligned: Note[][], current: number) {
  const spans = useMemo(() => passages(aligned), [aligned]);
  const [selection, setLocked] = useState<Passage | null>(null);
  const locked = selection && spans.includes(selection) ? selection : null;
  const active = locked?.start ?? current;
  const linkedSpans = locked
    ? [locked]
    : spans.filter((p) => contains(p, active));
  const selected = locked ? [locked.note] : notesFor(aligned, active);
  return { spans, locked, setLocked, active, linkedSpans, selected };
}
function notesFor(aligned: Note[][], index: number) {
  return aligned[index] ?? [];
}
// Prefer the occurrence closest to playback when a chorus repeats.
function nearestPassages(spans: Passage[], current: number, split: boolean) {
  const result = new Map<number, Passage>();
  if (!split) return result;
  const distance = (p: Passage) =>
    Math.max(0, p.start - current, current - p.end);
  for (const span of spans) {
    const previous = result.get(span.note.id);
    if (!previous || distance(span) < distance(previous))
      result.set(span.note.id, span);
  }
  return result;
}
function targetIndex(active: number, selected: Note[]) {
  return active < 0 ? -1 : selected[0]?.id;
}
export function Reader(props: React.ComponentProps<typeof DesktopReader>) {
  const compact = useCompact();
  if (compact && !props.children) return <MobileReader {...props} />;
  return <DesktopReader {...props} />;
}
function DesktopReader({
  seek,
  offset,
  reading,
  position,
  children,
  allNotes,
}: {
  seek: (at: number) => Promise<boolean>;
  offset: number;
  allNotes: boolean;
  reading: Reading;
  position: number;
  children?: React.ReactNode;
}) {
  const { lines, aligned, ordered, numbers } = reading;
  const current = lines.findLastIndex((l) => l.at <= position);
  const { spans, locked, setLocked, active, linkedSpans, selected } =
    usePassages(aligned, current);
  const [readingLyrics, setReadingLyrics] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const liveNotes = notesFor(aligned, current);
  const pinned = locked !== null;
  function resume() {
    setLocked(null);
    setBrowsing(false);
    setReadingLyrics(false);
  }
  function pin(p: Passage) {
    resume();
    if (p !== locked) setLocked(p);
  }
  const container = useRef<HTMLElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const split = !allNotes && ordered.length > 0;
  const destinations = useMemo(
    () => nearestPassages(spans, current, split),
    [spans, current, split],
  );
  function showPassage(p: Passage) {
    setReadingLyrics(false);
    setLocked(p);
  }
  const starts = useMemo(() => {
    const map = new Map<number, number>();
    aligned.forEach((row, i) =>
      row.forEach((n) => {
        if (!map.has(n.id)) map.set(n.id, lines[i].at);
      }),
    );
    return map;
  }, [aligned, lines]);
  useFollow(
    container,
    pinned ? ".passage-mark.pinned" : ".active",
    active,
    readingLyrics || allNotes,
    aligned,
  );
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
                  const linked = linkedSpans.some((p) => contains(p, i));
                  const distance = Math.min(Math.abs(i - active), 6);
                  return (
                    <div
                      key={i}
                      data-line={i}
                      className={verseClass(
                        live,
                        linked,
                        i === active,
                        linked && pinned,
                      )}
                      style={
                        {
                          gridRow: i + 1,
                          "--d": distance,
                        } as React.CSSProperties
                      }
                    >
                      <button
                        className="line"
                        aria-current={live ? "true" : undefined}
                        title={"Seek in SONE to " + stamp(line.at + offset)}
                        onClick={() =>
                          void seek(line.at).then((ok) => {
                            if (ok) resume();
                          })
                        }
                      >
                        {i === locked?.start && (
                          <Pin className="line-pin" aria-hidden="true" />
                        )}
                        <span>{line.text || "♪"}</span>
                      </button>
                    </div>
                  );
                })}
                <PassageMarks
                  spans={spans}
                  linked={linkedSpans}
                  locked={locked}
                  numbers={numbers}
                  pin={pin}
                />
              </div>
            </section>
          ))}
        {split && selected.length > 0 && (
          <FootnoteLink
            pinned={pinned}
            line={active}
            noteId={selected[0].id}
            key={selected[0].id}
          />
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
                  passage={destinations.get(note.id)}
                  showPassage={showPassage}
                  number={index + 1}
                  highlighted={liveNotes.includes(note)}
                  pinned={pinned && selected.includes(note)}
                  at={starts.get(note.id)}
                  note={note}
                />
              ))}
            </div>
          </div>
        )}
      </div>
      <ReadingStatus
        pinnedAt={locked === null ? null : lines[locked.start].at}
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
