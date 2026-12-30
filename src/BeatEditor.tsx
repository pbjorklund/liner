import { useEffect, useRef, useState } from "react";
import {
  measures,
  recount,
  type tempoSections,
  tapTempo,
  type Meter,
  type Grid,
  type Anchor,
} from "./barGrid.ts";
import type { Estimate } from "./barEstimate.ts";
import type { Playback, Settings } from "./barSettings.ts";

function MeterChoice({
  meter,
  change,
}: {
  meter: Meter;
  change: (m: Meter) => void;
}) {
  return (
    <label>
      Meter
      <select value={meter} onChange={(e) => change(e.target.value as Meter)}>
        <option>4/4</option>
        <option>3/4</option>
        <option>6/8</option>
      </select>
    </label>
  );
}
function Numeric({
  label,
  value,
  change,
}: {
  label: string;
  value: number;
  change: (n: number) => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        step="any"
        value={Number.isFinite(value) ? value : ""}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  );
}
function Nudge({
  value,
  change,
}: {
  value: number;
  change: (n: number) => void;
}) {
  return (
    <>
      <button type="button" onClick={() => change(Math.max(0, value - 10))}>
        −10 ms
      </button>
      <button type="button" onClick={() => change(value + 10)}>
        +10 ms
      </button>
    </>
  );
}
function useTaps(clock: Playback) {
  const [taps, set] = useState<number[]>([]);
  const last = useRef<{ wall: number; position: number } | undefined>(
    undefined,
  );
  useEffect(() => {
    const wall = performance.now(),
      position = clock.read(wall);
    if (!clock.playing || position === undefined) {
      last.current = undefined;
      if (taps.length) set([]);
      return;
    }
    const prev = last.current;
    if (
      prev &&
      taps.length &&
      (prev.position > position ||
        position - prev.position > Math.max(500, (wall - prev.wall) * 3))
    )
      set([]);
    last.current = { wall, position };
  }, [clock, taps]);
  return {
    count: taps.length,
    tap() {
      const time = clock.read(performance.now());
      if (time === undefined) return;
      const next = [...taps.slice(-8), time];
      set(next);
      return tapTempo(next);
    },
  };
}
type Sections = ReturnType<typeof tempoSections>;

function Anchors({
  grid,
  change,
  clock,
  sections,
}: {
  grid: Grid;
  sections?: Sections;
  change: (value: Partial<Grid>) => void;
  clock: Playback;
}) {
  const [point, set] = useState<Anchor>({ bar: 2, beat: 1, at: 0 });
  const [section, toggle] = useState(false);
  const [error, problem] = useState("");
  function update(p: Partial<Anchor>) {
    set({ ...point, ...p });
    problem("");
  }
  function insert() {
    const a = section
      ? {
          ...point,
          beat: 1,
          bpm: point.bpm ?? grid.bpm,
          meter: point.meter ?? grid.meter,
        }
      : { bar: point.bar, beat: point.beat, at: point.at };
    const anchors = [...grid.anchors, a].sort(
      (a, b) => a.bar - b.bar || a.beat - b.beat,
    );
    try {
      measures({ ...grid, anchors }, clock.duration, 0);
      change({ anchors });
      problem("");
    } catch (e) {
      problem((e as Error).message);
    }
  }
  return (
    <details>
      <summary>Correct drift or change meter</summary>
      {[...grid.anchors]
        .sort((a, b) => a.bar - b.bar || a.beat - b.beat)
        .map((a, i) => (
          <div className="bar-fields" key={i}>
            <span>
              Bar {a.bar}, beat {a.beat} at {a.at} ms {a.meter}
              {sections && ` · ${sections[i + 1].bpm} BPM`}
            </span>
            <button
              type="button"
              onClick={() =>
                change({ anchors: grid.anchors.filter((v) => v !== a) })
              }
            >
              Remove
            </button>
          </div>
        ))}
      <p>
        The time between marks sets the tempo. After the last mark, Liner uses
        the BPM you enter or continues at the last measured tempo.
      </p>
      <button
        type="button"
        aria-pressed={section}
        onClick={() => toggle(!section)}
      >
        New tempo or meter
      </button>
      <div className="bar-fields">
        <Numeric
          label="Bar"
          value={point.bar}
          change={(bar) => update({ bar })}
        />
        {section ? (
          <>
            <MeterChoice
              meter={point.meter ?? grid.meter}
              change={(meter) => update({ meter })}
            />
            <Numeric
              label="New BPM"
              value={point.bpm ?? grid.bpm}
              change={(bpm) => update({ bpm })}
            />
          </>
        ) : (
          <Numeric
            label="Beat"
            value={point.beat}
            change={(beat) => update({ beat })}
          />
        )}
        <Numeric
          label="Time (ms)"
          value={point.at}
          change={(at) => update({ at })}
        />
        <button
          type="button"
          disabled={clock.read(performance.now()) === undefined}
          onClick={() =>
            update({ at: Math.round(clock.read(performance.now())!) })
          }
        >
          Use current time
        </button>
        <button type="button" onClick={insert}>
          Add mark
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
function GridSource({ basis }: { basis: Estimate["basis"] }) {
  if (basis === "sections")
    return (
      <p>
        Tempo changes estimated from lyric timestamps. A change in flow can look
        like a beat switch. Check the marks below or choose Find beats to use a
        recording.
      </p>
    );
  if (basis === "fallback")
    return (
      <p>
        Too few regular timestamps to estimate the beat. Bars uses the settings
        below as a starting point.
      </p>
    );
  return (
    <p>
      {basis === "metadata"
        ? "Tempo from the file or player."
        : "Estimated from lyric timestamps."}{" "}
      Adjust the beat only if it sounds off.
    </p>
  );
}

function TempoControls({
  grid,
  sections,
  change,
  clock,
}: {
  grid: Grid;
  sections?: Sections;
  change: (patch: Partial<Grid>) => void;
  clock: Playback;
}) {
  const { count, tap } = useTaps(clock);
  const half = recount(grid, 0.5);
  const double = recount(grid, 2);
  const marked = grid.anchors.length > 0;
  return (
    <>
      <div className="bar-fields">
        <MeterChoice meter={grid.meter} change={(meter) => change({ meter })} />
        {marked ? (
          <>
            {sections && <span>Opening tempo: {sections[0].bpm} BPM</span>}
            <button
              type="button"
              onClick={() =>
                change({ bpm: sections?.[0].bpm ?? grid.bpm, anchors: [] })
              }
            >
              Remove all marks
            </button>
          </>
        ) : (
          <Numeric
            label={
              grid.meter === "6/8" ? "BPM · dotted quarter" : "BPM · quarter"
            }
            value={grid.bpm}
            change={(bpm) => change({ bpm })}
          />
        )}
        <button
          type="button"
          disabled={!half}
          onClick={() => half && change(half)}
        >
          Half
        </button>
        <button
          type="button"
          disabled={!double}
          onClick={() => double && change(double)}
        >
          Double
        </button>
      </div>
      {marked && (
        <p>
          Marks set the tempo. Remove them to enter or tap one BPM for the whole
          song.
          {!half &&
            " Half would move a mark off its beat or a change off the downbeat."}
        </p>
      )}
      {!marked && clock.read(performance.now()) !== undefined && (
        <button
          type="button"
          disabled={!clock.playing}
          onClick={() => {
            const bpm = tap();
            if (bpm) change({ bpm });
          }}
        >
          Tap tempo {count < 4 ? count + "/4" : ""}
        </button>
      )}
    </>
  );
}

export function BeatEditor({
  value,
  estimate,
  update,
  clock,
  sections,
}: {
  value: Settings;
  sections?: Sections;
  estimate: Estimate;
  update: (patch: Partial<Settings>) => void;
  clock: Playback;
}) {
  const { grid } = value;
  const change = (patch: Partial<Grid>) =>
    update({
      automatic: false,
      audio: undefined,
      grid: { ...grid, ...patch, cueResolution: undefined },
    });
  const canMark = clock.read(performance.now()) !== undefined;
  return (
    <>
      {value.audio && <p>Beat map estimated from a local recording.</p>}
      {value.automatic ? (
        <GridSource basis={estimate.basis} />
      ) : (
        <button
          type="button"
          onClick={() =>
            update({ automatic: true, audio: undefined, grid: estimate.grid })
          }
        >
          Use automatic timing
        </button>
      )}
      <TempoControls {...{ grid, sections, change, clock }} />
      <div className="bar-fields">
        <Numeric
          label="First downbeat (ms)"
          value={grid.start}
          change={(start) => change({ start })}
        />
        <Nudge value={grid.start} change={(start) => change({ start })} />
        {canMark && (
          <button
            type="button"
            onClick={() =>
              change({ start: Math.round(clock.read(performance.now())!) })
            }
          >
            Mark bar 1
          </button>
        )}
      </div>
      <Anchors {...{ grid, sections, change, clock }} />
    </>
  );
}
