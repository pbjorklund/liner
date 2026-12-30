import { useEffect, useMemo, useRef, useState } from "react";
import type { CueLine } from "./timing.ts";
import {
  boundaries,
  phrases,
  hitsFor,
  type Unit,
  type Change,
} from "./barLyrics.ts";
import { pronunciations, rhymes, type Dictionary } from "./barRhymes.ts";
import { hitWindow, editHit } from "./barEdits.ts";
import type { Settings, Playback } from "./barSettings.ts";

type ChangeUnit = (id: string, patch: Change) => void;
function Split({ unit, change }: { unit: Unit; change: ChangeUnit }) {
  const cuts = [...boundaries(unit.text.trimEnd())].slice(1);
  return (
    <div className="bar-fields">
      {cuts.length > 0 && (
        <label>
          Split
          <select
            value=""
            onChange={(e) =>
              change(unit.voice + ":" + (unit.from + Number(e.target.value)), {
                split: true,
                join: false,
              })
            }
          >
            <option value="" disabled>
              Choose break
            </option>
            {cuts.map((i) => (
              <option key={i} value={i}>
                {unit.text.slice(0, i)} · {unit.text.slice(i)}
              </option>
            ))}
          </select>
        </label>
      )}
      {unit.from > 0 && (
        <button
          type="button"
          onClick={() => change(unit.id, { join: true, split: false })}
        >
          Join previous
        </button>
      )}
      <button
        type="button"
        aria-pressed={unit.ending}
        onClick={() => change(unit.id, { ending: !unit.ending })}
      >
        Line ending
      </button>
    </div>
  );
}
function HitTime({
  unit,
  change,
  clock,
  bounds,
}: {
  bounds: ReturnType<typeof hitWindow>;
  unit: Unit;
  change: ChangeUnit;
  clock: Playback;
}) {
  const [start, set] = useState(String(unit.at ?? "")),
    [end, until] = useState(String(unit.end ?? ""));
  const at = Number(start),
    stop = Number(end);
  const valid = start !== "" && bounds.allows(at);
  const validEnd =
    !end || (Number.isSafeInteger(stop) && stop > at && stop <= bounds.limit);
  return (
    <>
      <div className="bar-fields">
        <label>
          Start (ms)
          <input
            type="number"
            value={start}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <label>
          End (ms)
          <input
            type="number"
            value={end}
            onChange={(e) => until(e.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={!valid || !validEnd}
          onClick={() => change(unit.id, { at, end: end ? stop : undefined })}
        >
          Set hit
        </button>
      </div>
      {start && !valid && (
        <p role="alert">
          Choose a start within the track and between the surrounding
          timestamps.
        </p>
      )}
      {valid && !validEnd && (
        <p role="alert">
          Choose an end after the start. Leave room for the following syllables.
        </p>
      )}
      <div className="bar-fields">
        {[-10, 10].map((delta) => (
          <button
            type="button"
            key={delta}
            disabled={
              !valid ||
              !validEnd ||
              !bounds.allows(at + delta) ||
              (!!end && at + delta >= stop)
            }
            onClick={() => {
              set(String(at + delta));
              change(unit.id, { at: at + delta, end: end ? stop : undefined });
            }}
          >
            {delta > 0 ? "+" : ""}
            {delta} ms
          </button>
        ))}
        {clock.seek && (
          <button
            type="button"
            disabled={!valid}
            onClick={() => void clock.seek?.(at)}
          >
            Seek here
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            set(String(unit.at ?? ""));
            until(String(unit.end ?? ""));
            if (unit.changed.at !== undefined || unit.changed.end !== undefined)
              change(unit.id, { at: undefined, end: undefined });
          }}
        >
          Use original timing
        </button>
      </div>
    </>
  );
}
function MatchEditor({
  unit,
  word,
  dict,
  change,
  families,
  link,
}: {
  unit: Unit;
  dict: Dictionary;
  change: ChangeUnit;
  families: string[];
  word: string;
  link: () => void;
}) {
  const variants = pronunciations(dict, word);
  return (
    <>
      {variants.length > 1 && (
        <label>
          Pronunciation
          <select
            value={unit.changed.pronunciation ?? ""}
            onChange={(e) => change(unit.id, { pronunciation: e.target.value })}
          >
            <option value="">Uncertain</option>
            {variants.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      )}
      <div className="bar-fields">
        <button type="button" onClick={link}>
          Link selected
        </button>
        <button type="button" onClick={() => change(unit.id, { family: "" })}>
          Unlink
        </button>
        <button
          type="button"
          onClick={() =>
            change(unit.id, { family: undefined, pronunciation: undefined })
          }
        >
          Use suggestion
        </button>
      </div>
      {families
        .filter((f) => !f.startsWith("@"))
        .map((f) => (
          <button
            type="button"
            key={f}
            onClick={() => change(unit.id, { family: f })}
          >
            Confirm{" "}
            {f
              .replace("near:", "near match: ")
              .replace("onset:", "alliteration: ")
              .replace("vowel:", "assonance: ")
              .replace("coda:", "consonance: ")
              .replace("motif:", "recurring word: ")
              .replace("start:", "repeated opening: ")
              .replace("close:", "repeated ending: ")
              .replace("prefix:", "matching opening: ")
              .replace("repeat:", "repeat: ")}
          </button>
        ))}
    </>
  );
}
function useCapture(clock: Playback) {
  const [armed, arm] = useState(false);
  const last = useRef<{ at: number; wall: number } | undefined>(undefined);
  useEffect(() => {
    const wall = performance.now(),
      at = clock.read(wall),
      prev = last.current;
    if (at === undefined || !clock.playing || document.hidden) {
      arm(false);
      last.current = undefined;
      return;
    }
    if (
      prev &&
      (at < prev.at || at - prev.at > Math.max(500, (wall - prev.wall) * 3))
    )
      arm(false);
    last.current = { wall, at };
  }, [clock]);
  useEffect(() => {
    const stop = () => arm(false);
    document.addEventListener("visibilitychange", stop);
    return () => document.removeEventListener("visibilitychange", stop);
  }, []);
  return { armed, arm };
}

function captureClock(
  clock: Playback,
  arm: (value: boolean) => void,
): Playback {
  const seek = clock.seek;
  return seek
    ? {
        ...clock,
        seek: (at) => {
          arm(false);
          return seek(at);
        },
      }
    : clock;
}
type HitProps = {
  value: Settings;
  lines: CueLine[];
  dict: Dictionary;
  clock: Playback;
  update: (p: Partial<Settings>) => void;
};
function wordAt(units: Unit[], index: number) {
  const first = units[index];
  let word = first.text;
  if (!first.part) {
    for (
      let i = index + 1;
      units[i]?.part && units[i].voice === first.voice;
      i++
    )
      word += units[i].text;
  }
  return word.trim();
}
export function HitEditor({ value, lines, dict, clock, update }: HitProps) {
  const rows = useMemo(
    () =>
      phrases(lines, value.edits, value.language === "English" ? dict : null),
    [value.edits, lines, dict, value.language],
  );
  const estimates = useMemo(() => {
    const hits = hitsFor(
      lines,
      rows,
      true,
      clock.offset,
      clock.duration,
      value.grid,
    );
    return new Map(
      hits
        .filter((h) => h.origin === "estimated")
        .map((h) => [h.units[0].id, Math.round(h.at - clock.offset)]),
    );
  }, [lines, rows, clock.offset, clock.duration, value.grid]);
  const matches = useMemo(
    () =>
      rhymes(
        rows,
        value.language === "English" ? dict : {},
        "both",
        value.near,
      ),
    [rows, dict, value.language, value.near],
  );
  const units = useMemo(() => rows.flatMap((row) => row.units), [rows]);
  const [cursor, go] = useState(0),
    [picked, pick] = useState<string[]>([]);
  const { armed, arm } = useCapture(clock);
  const [missed, miss] = useState<string>();
  const index = Math.min(cursor, units.length - 1),
    unit = units[index];
  if (!unit) return <p>No words to mark.</p>;
  const bounds = hitWindow(
    rows[unit.voice].units,
    unit,
    lines[unit.voice],
    clock,
  );
  const change: ChangeUnit = (id, patch) => {
    miss(undefined);
    if (patch.join) {
      go(Math.max(0, index - 1));
      pick((previous) => previous.filter((key) => key !== id));
    }
    update({
      edits: editHit(value.edits, units, index, id, patch, lines[unit.voice]),
    });
  };
  function link() {
    const edits = { ...value.edits },
      family = "@" + unit.id;
    for (const id of new Set([...picked, unit.id]))
      edits[id] = { ...edits[id], family };
    update({ edits });
    pick([]);
  }
  function tap() {
    const at = clock.read(performance.now());
    if (!clock.playing || at === undefined) return;
    miss(undefined);
    if (!armed) {
      arm(true);
      return;
    }
    const stamp = Math.round(at - clock.offset);
    if (!bounds.allows(stamp)) {
      miss(unit.id);
      arm(false);
      return;
    }
    change(unit.id, { at: stamp, end: undefined });
    if (index === units.length - 1) arm(false);
    else go(index + 1);
  }
  return (
    <>
      <label>
        Passage
        <select
          value={unit.voice}
          onChange={(e) => {
            arm(false);
            go(units.findIndex((u) => u.voice === Number(e.target.value)));
          }}
        >
          {rows.map(
            (row, i) =>
              row.units.length > 0 && (
                <option key={i} value={i}>
                  {lines[i].text}
                </option>
              ),
          )}
        </select>
      </label>
      <nav className="mark-words" aria-label="Mark words">
        {rows[unit.voice].units.map((u) => (
          <button
            key={u.id}
            type="button"
            aria-pressed={picked.includes(u.id)}
            aria-current={u.id === unit.id}
            onClick={() => {
              go(units.indexOf(u));
              pick((p) =>
                p.includes(u.id) ? p.filter((id) => id !== u.id) : [...p, u.id],
              );
            }}
          >
            {u.text}
          </button>
        ))}
      </nav>
      <div className="bar-fields">
        <button type="button" disabled={!index} onClick={() => go(index - 1)}>
          Previous
        </button>
        <button
          type="button"
          disabled={
            !clock.playing || clock.read(performance.now()) === undefined
          }
          onClick={tap}
        >
          {armed ? "Tap hit" : "Start marking"}
        </button>
        {armed && (
          <button type="button" onClick={() => arm(false)}>
            Stop
          </button>
        )}
        <button
          type="button"
          disabled={index >= units.length - 1}
          onClick={() => go(index + 1)}
        >
          Skip
        </button>
      </div>
      <p>
        Tap or press Space on each syllable. Select syllables to link a rhyme
        across passages.
      </p>
      {estimates.has(unit.id) && (
        <p>
          Estimated start: {estimates.get(unit.id)} ms. Enter a time to replace
          the estimate.
        </p>
      )}
      {missed === unit.id && (
        <p role="alert">
          Tap between the surrounding timestamps. This tap was not saved.
        </p>
      )}
      <HitTime
        key={[unit.id, unit.at, unit.end].join("/")}
        {...{ unit, change, bounds }}
        clock={captureClock(clock, arm)}
      />
      <Split {...{ unit, change }} />
      <MatchEditor
        {...{ unit, dict, change, link }}
        word={wordAt(units, index)}
        families={matches.families.get(unit.id) ?? []}
      />
      <button
        type="button"
        onClick={() => {
          update({ edits: {} });
          pick([]);
          go(0);
          arm(false);
        }}
      >
        Reset all hits and rhymes
      </button>
    </>
  );
}
