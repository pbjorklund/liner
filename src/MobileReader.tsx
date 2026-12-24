import { AnnotationBody } from "./AnnotationBody.tsx";
import { Fragment, useMemo, useState, useSyncExternalStore } from "react";
import {
  passages,
  reading as buildReading,
  type Reading,
  type Note,
} from "./timing.ts";
import "./mobile.css";

const small = matchMedia("(max-width: 700px)");
function subscribe(change: () => void) {
  small.addEventListener("change", change);
  return () => small.removeEventListener("change", change);
}
export function useCompact() {
  return useSyncExternalStore(subscribe, () => small.matches);
}

function groupByEnd(aligned: Note[][]) {
  const groups = passages(aligned);
  const after = new Map<number, typeof groups>();
  for (const group of groups) {
    const list = after.get(group.end) ?? [];
    list.push(group);
    after.set(group.end, list);
  }
  return after;
}
function InlineNote({
  note,
  index,
  active,
  expanded,
  standalone = false,
}: {
  note: Note;
  index: number;
  active: boolean;
  expanded: boolean;
  standalone?: boolean;
}) {
  return (
    <details
      className="inline-note"
      open={expanded}
      aria-current={active ? "true" : undefined}
    >
      <summary>
        <span className="reference">{index}</span>{" "}
        {standalone ? note.fragment : note.author || "Genius community"}
      </summary>
      <AnnotationBody text={note.body} />
    </details>
  );
}
export function PhoneReader({
  source,
  notes,
}: {
  source: string;
  notes: Note[];
}) {
  const reading = useMemo(() => buildReading(source, notes), [source, notes]);
  return <MobileReader reading={reading} />;
}
export function MobileReader({
  reading,
  position,
  seek,
  allNotes = false,
}: {
  reading: Reading;
  position?: number;
  seek?: (at: number) => Promise<boolean>;
  allNotes?: boolean;
}) {
  const { aligned, ordered: notes, numbers } = reading;
  const lines = allNotes ? [] : reading.lines;
  const after = useMemo(() => groupByEnd(aligned), [aligned]);
  const current =
    position === undefined
      ? -1
      : lines.findLastIndex((line) => line.at <= position);
  const [expanded, setExpanded] = useState(true);
  return (
    <section className="continuous" aria-label="Lyrics and annotations">
      {notes.length > 0 && (
        <nav aria-label="Annotations">
          <span>
            {notes.length} {notes.length === 1 ? "annotation" : "annotations"}
          </span>
          <button
            onClick={(event) => {
              const state = !expanded;
              event.currentTarget
                .closest(".continuous")
                ?.querySelectorAll("details")
                .forEach((el) => (el.open = state));
              setExpanded(state);
            }}
          >
            {expanded ? "Collapse all" : "Expand all"}
          </button>
        </nav>
      )}
      {lines.map((line, i) => (
        <Fragment key={i}>
          <div className={i === current ? "row live" : "row"} data-line={i}>
            {seek ? (
              <button
                className="line"
                aria-current={i === current ? "true" : undefined}
                onClick={() => void seek(line.at)}
              >
                {line.text || "♪"}
              </button>
            ) : (
              <span className="line">{line.text || "♪"}</span>
            )}
          </div>
          {after.get(i)?.map(({ note, start, end }) => (
            <InlineNote
              key={note.id}
              index={numbers.get(note.id)!}
              note={note}
              active={current >= start && current <= end}
              expanded={expanded}
            />
          ))}
        </Fragment>
      ))}
      {!lines.length &&
        notes.map((note) => (
          <InlineNote
            key={note.id}
            index={numbers.get(note.id)!}
            note={note}
            active={false}
            expanded={expanded}
            standalone
          />
        ))}
    </section>
  );
}
