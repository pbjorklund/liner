import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  ArrowRight,
  AudioLines,
  LocateFixed,
  Minimize,
  MonitorPlay,
} from "lucide-react";
import { currentLine, passages, type Reading, type Track } from "./timing.ts";
import { AnnotationCredit } from "./AnnotationScore.tsx";
import { AnnotationBody } from "./AnnotationBody.tsx";
import { ReleaseDate } from "./ReleaseDate.tsx";
import { useFollow } from "./useFollow.ts";
import "./tv.css";

const TvContext = createContext<{
  active: boolean;
  enter: () => void;
  exit: () => void;
  busy: boolean;
  error: string;
} | null>(null);
export function TvProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const prior = useRef(false),
    pending = useRef(false);
  const change = useCallback(async (entering: boolean) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const original = await invoke<boolean>("tv_fullscreen", {
        enabled: entering || prior.current,
      });
      if (entering) prior.current = original;
      setActive(entering);
    } catch {
      setError(
        "Could not change fullscreen. Try again or use your window manager.",
      );
      if (!entering) setActive(false);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, []);
  const value = useMemo(
    () => ({
      active,
      busy,
      error,
      enter: () => void change(true),
      exit: () => void change(false),
    }),
    [active, busy, error, change],
  );
  return <TvContext.Provider value={value}>{children}</TvContext.Provider>;
}
export function TvSetting({ close }: { close: () => void }) {
  const { active, busy, error, enter } = useContext(TvContext)!;
  useEffect(() => {
    if (active) close();
  }, [active, close]);
  return (
    <section className="tv-setting">
      <button type="button" autoFocus disabled={busy} onClick={enter}>
        <MonitorPlay />
        Enter TV mode
      </button>
      <p>
        Fullscreen lyrics and notes for reading at a distance. Press Esc to
        return.
      </p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
function clock(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

type Playback = {
  track: Track;
  model: Reading;
  position?: number;
  offset: number;
  message: string;
};
export function TvDisplay(
  props: (Playback | { waiting: string }) & { player?: string },
) {
  const player = props.player || "any player";
  const { active, exit } = useContext(TvContext)!;
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!active || !el) return;
    el.showModal();
    el.querySelector<HTMLElement>(".tv-stage")?.focus();
    return () => el.close();
  }, [active]);
  if (!active) return null;
  return (
    <dialog
      className="tv"
      aria-label="TV mode"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        exit();
      }}
    >
      <div className="tv-stage" tabIndex={-1}>
        <header>
          <b>
            <AudioLines />
            Liner
          </b>
          <span>
            {"waiting" in props
              ? `Waiting for ${player}`
              : props.track.playing
                ? `Playing · ${player}`
                : `Paused · ${player}`}
          </span>
          <button type="button" onClick={exit}>
            <Minimize />
            Exit TV mode
          </button>
        </header>
        {"waiting" in props ? (
          <p className="tv-empty">{props.waiting}</p>
        ) : (
          <Broadcast {...props} />
        )}
      </div>
    </dialog>
  );
}
function Lyrics({
  lines,
  current,
  message,
}: {
  lines: Reading["lines"];
  current: number;
  message: string;
}) {
  const verse = useRef<HTMLDivElement>(null);
  useFollow(verse, "[aria-current]", current, false, lines);
  return (
    <div className="tv-lyrics" ref={verse} aria-label="TV lyrics">
      {lines.length ? (
        <div>
          {lines.map((l, i) => (
            <p
              key={i}
              aria-current={current === i ? "true" : undefined}
              className={Math.abs(current - i) === 1 ? "near" : ""}
            >
              {l.text || "♪"}
            </p>
          ))}
        </div>
      ) : (
        <p className="tv-empty">
          {message || "No synced lyrics for this track."}
        </p>
      )}
    </div>
  );
}
function useNavigation(model: Reading, current: number) {
  const { lines, aligned, ordered } = model;
  const cues = useMemo(() => passages(aligned), [aligned]);
  const latest = cues.findLastIndex((c) => c.start <= current);
  const [pin, setPin] = useState<{ id: number; start?: number } | null>(null);
  const held = useMemo(() => {
    if (!pin) return null;
    const found = lines.length
      ? cues.findIndex((c) => c.note.id === pin.id && c.start === pin.start)
      : ordered.findIndex((n) => n.id === pin.id);
    return found < 0 ? null : found;
  }, [pin, lines, cues, ordered]);
  function setHeld(at: number | null) {
    if (at === null) return setPin(null);
    const item = cues[at]?.note ?? ordered[at];
    if (item) setPin({ id: item.id, start: cues[at]?.start });
  }
  const index = held ?? (lines.length ? latest : 0);
  const count = lines.length ? cues.length : ordered.length;
  const cue = cues[index];
  const note = cue?.note ?? (!lines.length ? ordered[index] : undefined);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [note?.id, cue?.start]);
  function step(direction: number) {
    const next = index + direction;
    if (next >= 0 && next < count) setHeld(next);
  }
  function resume() {
    setHeld(null);
    if (body.current) body.current.scrollTop = 0;
  }
  useEffect(() => {
    function scrollNote(down: boolean) {
      const el = body.current;
      if (!el || !note) return false;
      setHeld(index);
      el.scrollBy({
        top: el.clientHeight * 0.65 * (down ? 1 : -1),
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
      return true;
    }
    function key(event: KeyboardEvent) {
      if (
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.target instanceof HTMLInputElement
      )
        return;
      switch (event.key) {
        case "ArrowLeft":
          step(-1);
          break;
        case "ArrowRight":
          step(1);
          break;
        case "ArrowUp":
        case "ArrowDown":
          if (!scrollNote(event.key === "ArrowDown")) return;
          break;
        case "Enter":
          if ((event.target as Element)?.closest("button")) return;
          resume();
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [index, count, note]);
  return {
    index,
    count,
    cue,
    note,
    body,
    held,
    step,
    resume,
    hold: () => {
      if (note) setHeld(index);
    },
    first: cues[0],
  };
}
function NoteControls({ nav }: { nav: ReturnType<typeof useNavigation> }) {
  return (
    <nav aria-label="TV annotations">
      <button disabled={nav.index <= 0} onClick={() => nav.step(-1)}>
        <ArrowLeft /> Previous
      </button>
      <button disabled={nav.index >= nav.count - 1} onClick={() => nav.step(1)}>
        Next <ArrowRight />
      </button>
      <span>↑ ↓ Scroll note</span>
      {nav.held !== null && (
        <button className="tv-resume" onClick={nav.resume}>
          <LocateFixed /> Resume live
        </button>
      )}
    </nav>
  );
}
function noteLabel(
  { held, cue, note }: ReturnType<typeof useNavigation>,
  current: number,
) {
  if (held !== null) return "Pinned";
  if (cue && cue.end >= current) return "Live note";
  return note ? "Last note" : "Notes";
}
function Notes({
  nav,
  model,
  current,
  offset,
}: {
  nav: ReturnType<typeof useNavigation>;
  model: Reading;
  current: number;
  offset: number;
}) {
  const { held, cue, note, body, hold, first } = nav;
  if (!nav.count) return null;
  const label = noteLabel(nav, current);
  const at = cue && model.lines[cue.start].at;
  const firstAt = first && model.lines[first.start].at;
  return (
    <div
      className="tv-notes"
      data-inactive={
        held === null && (!cue || cue.end < current) ? true : undefined
      }
    >
      <header>
        <span>{label}</span>
        {note && (
          <span>
            {model.numbers.get(note.id)} / {model.ordered.length}
          </span>
        )}
        {at !== undefined && <time>{clock(at + offset)}</time>}
      </header>
      <NoteControls nav={nav} />
      <div
        className="tv-text"
        key={note?.id ?? "intro"}
        ref={body}
        onWheel={hold}
      >
        {note ? (
          <>
            <AnnotationBody text={note.body} />
            <small>
              <AnnotationCredit note={note} />
            </small>
          </>
        ) : (
          firstAt !== undefined && (
            <p>The first note appears at {clock(firstAt + offset)}.</p>
          )
        )}
      </div>
    </div>
  );
}
export function TvReading({
  track,
  model,
  position,
  offset,
  message,
}: Omit<Playback, "track"> & { track?: Track }) {
  const current = currentLine(
    model.lines,
    position === undefined ? undefined : position - offset,
  );
  const nav = useNavigation(model, current);
  return (
    <div className="tv-grid">
      <div className="tv-info">
        {track && (
          <div className="tv-track">
            {track.art && <img src={track.art} alt="" />}
            <div>
              <h1>{track.title}</h1>
              <p>{track.artist}</p>
              <p>
                {track.album}
                <ReleaseDate date={track.date} />
              </p>
            </div>
          </div>
        )}
        <Notes nav={nav} model={model} current={current} offset={offset} />
      </div>
      <Lyrics lines={model.lines} current={current} message={message} />
    </div>
  );
}
function Broadcast(props: Playback) {
  const { track, position } = props;
  return (
    <>
      <TvReading {...props} />
      <footer>
        <div className="tv-time">
          {position === undefined
            ? "Playback position unavailable"
            : clock(position)}
          {position !== undefined && track.duration > 0 && (
            <>
              <progress
                aria-label="Track position"
                value={position}
                max={track.duration}
              />
              {clock(track.duration)}
            </>
          )}
        </div>
      </footer>
    </>
  );
}
