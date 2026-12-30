/// <reference types="vite/client" />
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { measures, tempoSections, type Grid } from "./barGrid.ts";
import type { Estimate } from "./barEstimate.ts";
import { BeatEditor } from "./BeatEditor.tsx";
import { RecordingEditor } from "./RecordingEditor.tsx";
import { defaults, type Playback, type Settings } from "./barSettings.ts";
import type { CueLine } from "./timing.ts";
import type { Dictionary, Filter } from "./barRhymes.ts";
import { HitEditor } from "./HitEditor.tsx";
import notices from "./bar-notices.txt?raw";

type EditorProps = {
  settings?: Settings;
  estimate: Estimate;
  clock: Playback;
  lines: CueLine[];
  dict: Dictionary;
  warning?: string;
  edit: (open: boolean) => void;
  apply: (settings?: Settings) => void;
};
type Update = (value: Partial<Settings>) => void;
function ViewOptions({ value, update }: { value: Settings; update: Update }) {
  return (
    <>
      <div className="bar-fields">
        <label>
          Timing
          <select
            value={value.detail ? "Syllables" : "Words"}
            onChange={(e) => update({ detail: e.target.value === "Syllables" })}
          >
            <option>Words</option>
            <option>Syllables</option>
          </select>
        </label>
        <label>
          Zoom
          <select
            value={value.zoom}
            onChange={(e) => update({ zoom: Number(e.target.value) })}
          >
            {[1, 1.5, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
        </label>
        <label>
          Rhymes
          <select
            value={value.filter}
            onChange={(e) => update({ filter: e.target.value as Filter })}
          >
            <option value="both">Both</option>
            <option value="internal">Internal</option>
            <option value="ends">Endings</option>
            <option value="off">Off</option>
          </select>
        </label>
        <label>
          Pronunciation
          <select
            value={value.language}
            onChange={(e) =>
              update({ language: e.target.value as Settings["language"] })
            }
          >
            <option>English</option>
            <option>Manual</option>
          </select>
        </label>
      </div>
      <button
        type="button"
        aria-pressed={value.near}
        onClick={() => update({ near: !value.near })}
      >
        Suggest near rhymes
      </button>
      <p>
        Liner estimates missing syllable starts between timestamps. Use Mark
        hits to correct a split or time. Manual skips English pronunciation
        suggestions.
      </p>
      <details>
        <summary>Dictionary and licenses</summary>
        <pre>{notices}</pre>
      </details>
    </>
  );
}
function preview(grid: Grid, duration: number) {
  try {
    const rows = measures(grid, duration, grid.start + 6000);
    const start = rows.findIndex((r) => r.number === 1);
    const last = Math.max(1, ...grid.anchors.map((a) => a.bar));
    const projected = rows
      .slice(start, start + 4)
      .map((r) => Math.round(r.start) + " ms")
      .join(" · ");
    return {
      sections: tempoSections(grid),
      text:
        projected +
        (grid.anchors.length
          ? " · Refit through bar " + last + " and project forward"
          : ""),
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
export function BarEditor({
  settings,
  estimate,
  clock,
  lines,
  dict,
  edit,
  apply,
  warning,
}: EditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [history, set] = useState([settings ?? defaults]);
  const [panel, show] = useState<"beat" | "hits" | "recording">(() =>
    lines.some((line) => line.at !== undefined) ? "beat" : "hits",
  );
  const value = history[history.length - 1];
  const check = useMemo(
    () => preview(value.grid, clock.duration),
    [value.grid, clock.duration],
  );
  const timed =
    lines.some((l) => l.at !== undefined) ||
    Object.values(value.edits).some((edit) => edit.at !== undefined);
  const update: Update = (patch) =>
    set((h) => [...h.slice(-49), { ...h[h.length - 1], ...patch }]);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function save(event: FormEvent) {
    event.preventDefault();
    if (panel !== "recording" && timed && !check.error) apply(value);
  }
  return (
    <dialog
      className="bar-editor"
      aria-label="Bar settings"
      ref={dialog}
      onCancel={() => edit(false)}
    >
      <form onSubmit={save}>
        <nav>
          <button
            type="button"
            aria-pressed={panel === "beat"}
            onClick={() => show("beat")}
          >
            Beat and display
          </button>
          <button
            type="button"
            aria-pressed={panel === "hits"}
            onClick={() => show("hits")}
          >
            Mark hits
          </button>
          <button
            type="button"
            aria-pressed={panel === "recording"}
            disabled={!!check.error}
            onClick={() => show("recording")}
          >
            Find beats
          </button>
        </nav>
        {warning && <p role="status">{warning}</p>}
        {panel === "recording" ? (
          <RecordingEditor
            value={value}
            duration={clock.duration}
            onReview={(grid) => {
              if (grid) update({ grid, automatic: false, audio: true });
              show("beat");
            }}
          />
        ) : panel === "hits" ? (
          <HitEditor {...{ value, lines, dict, clock, update }} />
        ) : (
          <>
            <BeatEditor
              {...{ value, estimate, update, clock }}
              sections={check.sections}
            />
            {check.text && <p>Projected downbeats: {check.text}</p>}
            <ViewOptions value={value} update={update} />
          </>
        )}
        {check.error && <p role="alert">{check.error}</p>}
        {!timed && (
          <p role="status">
            This file has no timing. Use Mark hits to place the first word.
          </p>
        )}
        <footer>
          <button type="button" onClick={() => edit(false)}>
            Cancel
          </button>
          {panel !== "recording" && settings && (
            <button
              type="button"
              onClick={() => {
                if (
                  window.confirm(
                    "Remove this recording’s bar map and all its edits?",
                  )
                )
                  apply();
              }}
            >
              Reset track
            </button>
          )}
          <button
            type="button"
            disabled={history.length === 1 || panel === "recording"}
            onClick={() => set((h) => h.slice(0, -1))}
          >
            Undo
          </button>
          <button
            className="primary"
            disabled={panel === "recording" || !!check.error || !timed}
          >
            Save bars
          </button>
        </footer>
      </form>
    </dialog>
  );
}
