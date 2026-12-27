import { AnnotationCredit } from "./AnnotationScore.tsx";
import { AnnotationBody } from "./AnnotationBody.tsx";
import { useMemo, useState } from "react";
import { MobileReader, useCompact } from "./MobileReader.tsx";
import { FootnoteLink } from "./FootnoteLink.tsx";
import { LocateFixed, Pin, AudioLines } from "lucide-react";
import { BarsLoading, BarsView, useBars } from "./Bars.tsx";
import {
  currentLine,
  type Reading,
  passages,
  type Passage,
  type Note,
} from "./timing.ts";

import { useLivePanes } from "./LiveLayout.tsx";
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
      data-credit={note.id}
      data-start={passage?.start}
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
        <AnnotationCredit note={note} />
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
function usePassages(aligned: Note[][], current: number, initialPin?: Passage) {
  const spans = useMemo(() => passages(aligned), [aligned]);
  const [selection, setLocked] = useState<Passage | null>(initialPin ?? null);
  const locked = selection
    ? (spans.find(
        (p) => p.note.id === selection.note.id && p.start === selection.start,
      ) ?? null)
    : null;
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
export function Reader(props: React.ComponentProps<typeof DesktopReader>) {
  const compact = useCompact();
  const bars = useBars();
  if (bars.pending) return <BarsLoading />;
  if (compact && !props.children)
    return bars.active && !props.allNotes ? (
      <BarsView fit />
    ) : (
      <MobileReader {...props} />
    );
  return (
    <DesktopReader {...props} renderBars={bars.active ? BarsView : undefined} />
  );
}
export function DesktopReader({
  renderBars: RenderBars,
  seek,
  offset,
  reading,
  position,
  children,
  allNotes,
  initialPin,
}: {
  initialPin?: Passage;
  seek: (at: number) => Promise<boolean>;
  offset: number;
  allNotes: boolean;
  renderBars?: typeof BarsView;
  reading: Reading;
  position?: number;
  children?: React.ReactNode;
}) {
  const { lines, aligned, ordered, numbers } = reading;
  const current = currentLine(lines, position);
  const { spans, locked, setLocked, active, linkedSpans, selected } =
    usePassages(aligned, current, initialPin);
  const liveNotes = notesFor(aligned, current);
  const pinned = locked !== null;
  const panes = useLivePanes(reading, active, pinned, allNotes, !!RenderBars);
  const { split, container, rail } = panes;
  function resume() {
    setLocked(null);
    panes.resume();
  }
  function pin(p: Passage) {
    resume();
    if (p !== locked) setLocked(p);
  }
  const destinations = useMemo(
    () => nearestPassages(spans, current, split),
    [spans, current, split],
  );
  function showPassage(p: Passage) {
    panes.reveal();
    setLocked(p);
  }
  const starts = useMemo(() => {
    const map = new Map<number, number>();
    aligned.forEach((row, i) =>
      row.forEach((n) => {
        const at = lines[i].at;
        if (at !== undefined && !map.has(n.id)) map.set(n.id, at);
      }),
    );
    return map;
  }, [aligned, lines]);
  function jump(at: number) {
    return seek(at).then((ok) => {
      if (ok) resume();
      return ok;
    });
  }
  if (panes.bars && RenderBars)
    return (
      <RenderBars
        initialLine={locked?.start ?? panes.initialLine}
        resume={resume}
        browse={panes.browseBar}
      />
    );
  const status = (
    <ReadingStatus
      pinnedAt={locked === null ? null : lines[locked.start].at}
      browsing={panes.browsing}
      resume={resume}
    />
  );
  if (panes.inline)
    return (
      <>
        <div
          className="live-document"
          ref={panes.doc}
          tabIndex={0}
          {...panes.documentEvents}
        >
          <MobileReader
            reading={reading}
            position={position}
            seek={jump}
            pinned={locked}
          />
        </div>
        {status}
      </>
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
              {...panes.linesEvents}
            >
              <div className="verse">
                {lines.map(({ at, text }, i) => {
                  const live = i === current;
                  const linked = linkedSpans.some((p) => contains(p, i));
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
                      style={{ gridRow: i + 1 }}
                    >
                      {at === undefined ? (
                        <span className="line">{text}</span>
                      ) : (
                        <button
                          className="line"
                          aria-current={live ? "true" : undefined}
                          title={"Seek to " + stamp(at + offset)}
                          onClick={() => void jump(at)}
                        >
                          {i === locked?.start && (
                            <Pin className="line-pin" aria-hidden="true" />
                          )}
                          <span>{text || "♪"}</span>
                        </button>
                      )}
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
            {...panes.notesEvents}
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
      {status}
    </>
  );
}
function ReadingStatus({
  pinnedAt,
  browsing,
  resume,
}: {
  pinnedAt: number | null | undefined;
  browsing: boolean;
  resume: () => void;
}) {
  if (pinnedAt === null && !browsing) return null;
  return (
    <footer className="reading-status">
      {pinnedAt !== null ? (
        <strong className="pin-label">
          <Pin />
          {pinnedAt === undefined ? "Pinned" : "Pinned at " + stamp(pinnedAt)}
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
