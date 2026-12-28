import { AnnotationCredit } from "./AnnotationScore.tsx";
import { AnnotationBody } from "./AnnotationBody.tsx";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useBrowseAnchor } from "./browseAnchor.ts";
import { BarsProvider, PhoneLayout, useBarSource } from "./Bars.tsx";
import type { Playback } from "./barSettings.ts";
import { useFollow } from "./useFollow.ts";
import {
  currentLine,
  passages,
  reading as buildReading,
  type Reading,
  type Passage,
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
  const after = new Map<
    number,
    ((typeof groups)[number] & { repeat: boolean })[]
  >();
  const seen = new Set<number>();
  for (const group of groups) {
    const list = after.get(group.end) ?? [];
    list.push({ ...group, repeat: seen.has(group.note.id) });
    seen.add(group.note.id);
    after.set(group.end, list);
  }
  return after;
}
function InlineNote({
  note,
  index,
  active,
  expanded,
  start,
  pinned,
  standalone = false,
}: {
  note: Note;
  index: number;
  active: boolean;
  expanded: boolean;
  standalone?: boolean;
  start?: number;
  pinned?: boolean;
}) {
  return (
    <details
      className={pinned ? "inline-note pinned" : "inline-note"}
      data-note={note.id}
      data-start={start}
      data-credit={note.id}
      open={expanded}
      aria-current={active ? "true" : undefined}
    >
      <summary>
        <span className="reference">{index}</span>{" "}
        {standalone && <span className="quoted-passage">{note.fragment}</span>}
        <AnnotationCredit note={note} />
      </summary>
      <AnnotationBody text={note.body} />
    </details>
  );
}
function FollowDocument({
  current,
  reading,
}: {
  current?: number;
  reading: Reading;
}) {
  const pane = useRef(document.documentElement);
  const [browsing, hold] = useState(false);
  const inactive = current === undefined;
  useBrowseAnchor(pane, browsing || inactive, reading);
  useFollow(pane, ".phone .row.live", current, inactive || browsing, reading);
  useEffect(() => {
    if (inactive) return;
    function browse(event: Event) {
      if (event.target instanceof Element && event.target.closest("dialog"))
        return;
      hold(true);
    }
    function key(event: KeyboardEvent) {
      if (
        ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(
          event.key,
        )
      )
        browse(event);
    }
    window.addEventListener("wheel", browse, { passive: true });
    window.addEventListener("touchmove", browse, { passive: true });
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("wheel", browse);
      window.removeEventListener("touchmove", browse);
      window.removeEventListener("keydown", key);
    };
  }, [inactive]);
  if (!browsing || inactive) return null;
  return (
    <button className="resume-line" onClick={() => hold(false)}>
      Resume live
    </button>
  );
}

const noNotes: Note[] = [];
export function PhoneReader({
  visible,
  source,
  notes = noNotes,
  position,
  clock,
  file,
  recording,
}: {
  visible: boolean;
  source: string;
  clock: Playback;
  file?: string;
  recording: string;
  notes?: Note[];
  position?: number;
}) {
  const compact = useCompact();
  const reading = useMemo(() => buildReading(source, notes), [source, notes]);
  const barInput = useBarSource(source, file, recording);
  const other = useMemo(() => {
    const unique = new Map(notes.map((n) => [n.id, n]));
    return [...unique.values()].filter((n) => !reading.numbers.has(n.id));
  }, [notes, reading]);
  const normal = (
    <>
      <MobileReader
        reading={reading}
        position={reading.timed ? position : undefined}
      />
      {other.length > 0 && (
        <OtherNotes key={other.map((n) => n.id).join(":")} notes={other} />
      )}
    </>
  );
  if (!source) return normal;
  return (
    <BarsProvider
      key={barInput.key}
      source={source}
      file={file}
      clock={clock}
      recording={recording}
    >
      <PhoneLayout fit={compact || !!window.LinerAndroid} visible={visible}>
        {normal}
      </PhoneLayout>
    </BarsProvider>
  );
}
function OtherNotes({ notes }: { notes: Note[] }) {
  const [shown, setShown] = useState(false);
  return (
    <section className="other-notes">
      <button aria-expanded={shown} onClick={() => setShown(!shown)}>
        {shown ? "Hide" : "Show"} {notes.length} unmatched{" "}
        {notes.length === 1 ? "note" : "notes"}
      </button>
      {shown &&
        notes.map((note) => (
          <article key={note.id}>
            <h2>{note.fragment}</h2>
            <AnnotationCredit note={note} />
            <AnnotationBody text={note.body} />
          </article>
        ))}
    </section>
  );
}

function Repeat({ id, number }: { id: number; number: number }) {
  return (
    <button
      className="repeat-note"
      onClick={(event) => {
        const note = event.currentTarget
          .closest(".continuous")
          ?.querySelector<HTMLDetailsElement>(
            'details[data-note="' + id + '"]',
          );
        if (!note) return;
        note.open = true;
        note.querySelector("summary")?.focus();
        note.scrollIntoView({ block: "center" });
      }}
    >
      See note {number}
    </button>
  );
}

export function MobileReader({
  reading,
  position,
  seek,
  pinned,
  allNotes = false,
}: {
  reading: Reading;
  position?: number;
  seek?: (at: number) => Promise<boolean>;
  pinned?: Passage | null;
  allNotes?: boolean;
}) {
  const { aligned, ordered: notes, numbers } = reading;
  const lines = allNotes ? [] : reading.lines;
  const after = useMemo(() => groupByEnd(aligned), [aligned]);
  const current = currentLine(lines, position);
  const [expanded, setExpanded] = useState(true);
  return (
    <section className="continuous" aria-label="Lyrics and annotations">
      {!seek && (
        <FollowDocument
          current={position === undefined ? undefined : current}
          reading={reading}
        />
      )}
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
      {lines.map(({ at, text }, i) => (
        <Fragment key={i}>
          <div className={i === current ? "row live" : "row"} data-line={i}>
            {seek && at !== undefined ? (
              <button
                className="line"
                aria-current={i === current ? "true" : undefined}
                onClick={() => void seek(at)}
              >
                {text || "♪"}
              </button>
            ) : (
              <span
                className="line"
                aria-current={i === current ? "true" : undefined}
              >
                {text || "♪"}
              </span>
            )}
          </div>
          {after
            .get(i)
            ?.map(({ note, start, end, repeat }) =>
              repeat && !seek ? (
                <Repeat
                  key={note.id}
                  id={note.id}
                  number={numbers.get(note.id)!}
                />
              ) : (
                <InlineNote
                  key={note.id}
                  index={numbers.get(note.id)!}
                  note={note}
                  start={start}
                  pinned={pinned?.start === start && pinned.note.id === note.id}
                  active={current >= start && current <= end}
                  expanded={expanded}
                />
              ),
            )}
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
