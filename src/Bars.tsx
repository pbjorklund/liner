import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  defaults,
  chooseBars,
  useBarPreference,
  useBarSettings,
  clearBars,
  type Playback,
  type Settings,
} from "./barSettings.ts";
import { lyricLines } from "./barLyrics.ts";
import { estimateGrid } from "./barEstimate.ts";
import { cues } from "./timing.ts";
import type { Dictionary } from "./barRhymes.ts";
import { BarEditor } from "./BarEditor.tsx";
import { BarCanvas } from "./BarCanvas.tsx";
import { forgetLyrics } from "./lyricsCache.ts";
import { announce } from "./cacheEvents.ts";
import "./bars.css";

const empty: Dictionary = {};
function useDictionary(enabled: boolean) {
  const [dict, set] = useState<Dictionary>(empty);
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    import("cmu-pronouncing-dictionary")
      .then(({ dictionary }) => {
        if (live) set(dictionary);
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
    };
  }, [enabled]);
  return { dict, failed, preparing: enabled && dict === empty && !failed };
}

function hasTiming(
  lines: ReturnType<typeof lyricLines>,
  edits: Settings["edits"],
) {
  return (
    lines.some((l) => l.at !== undefined) ||
    Object.values(edits).some((e) => e.at !== undefined)
  );
}
export function useBarSource(
  source: string | undefined,
  file: string | undefined,
  recording: string,
) {
  return useMemo(
    () => ({
      key: JSON.stringify([source, file, recording]),
      source: source ?? "",
      file,
    }),
    [source, file, recording],
  );
}

type Input = {
  source: string;
  file?: string;
  recording: string;
  clock: Playback;
  loading?: boolean;
};
function useBarSession({ source, file, recording, clock, loading }: Input) {
  const [wanted, want] = useBarPreference();
  const [editing, edit] = useState(false);
  const { saved, save } = useBarSettings(
    recording,
    source + "\0" + (file ?? ""),
    clock.duration,
    want,
    edit,
  );
  const needed = !!(wanted && saved && source) || editing;
  const lines = useMemo(
    () => (needed ? lyricLines(source, file, clock.duration) : []),
    [needed, source, file, clock.duration],
  );
  const estimate = useMemo(
    () =>
      needed
        ? estimateGrid(lines, source, clock.duration, clock.bpm)
        : undefined,
    [needed, lines, source, clock.duration, clock.bpm],
  );
  const settings = useMemo(() => {
    const prior = saved?.settings;
    if (!estimate || (prior && prior.automatic !== true)) return prior;
    return { ...(prior ?? defaults), grid: estimate.grid };
  }, [saved, estimate]);
  const active = !!(wanted && settings && hasTiming(lines, settings.edits));
  const { dict, failed, preparing } = useDictionary(
    needed && (editing || settings?.language === "English"),
  );
  function select(on: boolean) {
    if (
      on &&
      !hasTiming(
        needed ? lines : cues(source, false).voices,
        settings?.edits ?? {},
      )
    ) {
      edit(true);
      return;
    }
    chooseBars(on);
  }
  function apply(next?: Settings) {
    const persisted = save(next);
    if (!persisted && !next) return;
    edit(false);
    chooseBars(!!next);
  }
  return {
    lines,
    clock,
    dict,
    preparing,
    failed,
    settings,
    estimate,
    active,
    pending: wanted && (source ? !saved : !!loading),
    editing,
    edit,
    select,
    apply,
    ready: !!saved,
    warning: saved?.warning,
  };
}
const Context = createContext<ReturnType<typeof useBarSession> | null>(null);
export function useBars() {
  return useContext(Context)!;
}

export function BarsProvider({
  children,
  ...input
}: Input & { children: ReactNode }) {
  const bars = useBarSession(input);
  return (
    <Context.Provider value={bars}>
      {children}
      {bars.editing && bars.estimate && (
        <BarEditor {...bars} estimate={bars.estimate} />
      )}
      {bars.active && !bars.editing && bars.warning && (
        <p role="status">{bars.warning}</p>
      )}
      {bars.active && bars.failed && (
        <p role="alert">
          Pronunciations unavailable. Manual rhyme colors still work.
        </p>
      )}
    </Context.Provider>
  );
}
export function BarButtons({
  remember,
  toggle = false,
}: {
  remember?: () => void;
  toggle?: boolean;
}) {
  const b = useBars();
  return (
    <>
      <button
        type="button"
        disabled={!b.ready}
        aria-pressed={b.active}
        onClick={() => {
          remember?.();
          b.select(toggle ? !b.active : true);
        }}
      >
        Bars
      </button>
      {b.settings && (
        <button type="button" onClick={() => b.edit(true)}>
          Edit bars
        </button>
      )}
    </>
  );
}
export function BarsLoading() {
  return (
    <div
      className="bar-loading"
      role="status"
      aria-busy="true"
      aria-label="Preparing bars"
    />
  );
}
export function BarsView({
  fit = false,
  initialLine,
  resume,
  browse,
}: {
  fit?: boolean;
  initialLine?: number;
  resume?: () => void;
  browse?: (line: number) => void;
}) {
  const { clock, settings, lines, dict, preparing, estimate } = useBars();
  if (preparing) return <BarsLoading />;
  if (!settings) return null;
  return (
    <BarCanvas
      fit={fit}
      basis={
        settings.automatic && estimate
          ? estimate.basis
          : settings.audio
            ? "audio"
            : "manual"
      }
      clock={clock}
      settings={settings}
      lines={lines}
      dictionary={settings.language === "English" ? dict : empty}
      initialLine={initialLine}
      resume={resume}
      browse={browse}
    />
  );
}
export function PhoneLayout({
  children,
  fit,
  visible,
}: {
  children: ReactNode;
  fit: boolean;
  visible: boolean;
}) {
  const bars = useBars();
  const android = !!window.LinerAndroid;
  const reader = useRef<HTMLDivElement>(null);
  const showGrid = android && visible && bars.active && !bars.preparing;
  useLayoutEffect(() => {
    if (!showGrid) return;
    // Bars scrolls inside its own pane. Reveal it on entry and rotation,
    // not every time the player reports a new position.
    const reveal = () => reader.current?.scrollIntoView({ block: "start" });
    reveal();
    window.addEventListener("resize", reveal);
    return () => window.removeEventListener("resize", reveal);
  }, [showGrid]);
  return (
    <div ref={reader} className={android ? "android-reader" : undefined}>
      <nav className="bar-layout" aria-label="Lyrics layout">
        <button
          type="button"
          aria-pressed={!bars.active}
          onClick={() => bars.select(false)}
        >
          Lyrics
        </button>
        <BarButtons toggle={android} />
      </nav>
      {bars.pending ? (
        <BarsLoading />
      ) : bars.active ? (
        <BarsView fit={fit} />
      ) : (
        children
      )}
    </div>
  );
}
export function BarsSetting() {
  const [wanted, , temporary] = useBarPreference();
  if (!window.LinerAndroid) return null;
  return (
    <div className="bars-setting">
      <button
        type="button"
        role="switch"
        aria-label="Show timed lyrics in bars"
        aria-checked={wanted}
        onClick={() => chooseBars(!wanted)}
      >
        Show timed lyrics in bars · {wanted ? "On" : "Off"}
      </button>
      {temporary && (
        <p role="status">This choice applies only until you close Liner.</p>
      )}
    </div>
  );
}
export function ClearBars() {
  const [message, set] = useState("");
  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (
            !window.confirm(
              "Clear saved bar maps, timing edits and rhyme choices from this device?",
            )
          )
            return;
          try {
            clearBars();
            set("Bar maps cleared.");
          } catch {
            set("Could not clear saved bar maps.");
          }
        }}
      >
        Clear bar maps
      </button>
      <button
        type="button"
        onClick={async () => {
          if (
            !window.confirm(
              "Clear downloaded lyrics and their word timings from this device? Your own files and bar maps will stay.",
            )
          )
            return;
          try {
            announce("lyrics");
            await forgetLyrics();
            set("Downloaded lyrics cleared.");
          } catch {
            set("Could not clear downloaded lyrics.");
          }
        }}
      >
        Clear downloaded lyrics
      </button>
      {message && <p role="status">{message}</p>}
    </>
  );
}
