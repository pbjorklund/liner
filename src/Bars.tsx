import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  defaults,
  chooseBars,
  preference,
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
  const [wanted, want] = useState(preference);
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
    want(on);
  }
  function apply(next?: Settings) {
    const persisted = save(next);
    if (!persisted && !next) return;
    edit(false);
    want(!!next);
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
export function BarButtons({ remember }: { remember?: () => void }) {
  const b = useBars();
  return (
    <>
      <button
        disabled={!b.ready}
        aria-pressed={b.active}
        onClick={() => {
          remember?.();
          b.select(true);
        }}
      >
        Bars
      </button>
      {b.settings && <button onClick={() => b.edit(true)}>Edit bars</button>}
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
  const { clock, settings, lines, dict, preparing } = useBars();
  if (preparing) return <BarsLoading />;
  if (!settings) return null;
  return (
    <BarCanvas
      fit={fit}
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
}: {
  children: ReactNode;
  fit: boolean;
}) {
  const bars = useBars();
  return (
    <>
      <nav className="bar-layout" aria-label="Lyrics layout">
        <button aria-pressed={!bars.active} onClick={() => bars.select(false)}>
          Lyrics
        </button>
        <BarButtons />
      </nav>
      {bars.pending ? (
        <BarsLoading />
      ) : bars.active ? (
        <BarsView fit={fit} />
      ) : (
        children
      )}
    </>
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
