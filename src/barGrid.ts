export type Meter = "4/4" | "3/4" | "6/8";
export type Anchor = {
  bar: number;
  beat: number;
  at: number;
  meter?: Meter;
  bpm?: number;
};
export type Grid = {
  meter: Meter;
  bpm: number;
  start: number;
  anchors: Anchor[];
  // Only for sections inferred from whole-millisecond lyric cues.
  cueResolution?: "ms";
};
export type Measure = {
  number: number;
  beats: number[];
  periods: number[];
  start: number;
  end: number;
};
export const pulses = { "4/4": 4, "3/4": 3, "6/8": 2 };
export const defaultGrid: Grid = {
  meter: "4/4",
  bpm: 120,
  start: 0,
  anchors: [],
};

export function tapTempo(taps: number[]) {
  if (taps.length < 4) return;
  const gaps = taps
    .slice(1)
    .map((t, i) => t - taps[i])
    .sort((a, b) => a - b);
  if (gaps[0] <= 0) return;
  const mid = Math.floor(gaps.length / 2);
  const ms = (gaps[mid] + gaps[gaps.length - 1 - mid]) / 2;
  return Math.round(6000000 / ms) / 100;
}

function interval(bpm: number) {
  const ms = 60000 / bpm;
  if (!(bpm > 0) || !Number.isFinite(ms) || ms < 1)
    throw Error("Enter a positive tempo with at least 1 ms per beat.");
  return ms;
}
function validate(a: Anchor, count: number, duration: number) {
  if (
    !Number.isInteger(a.bar) ||
    a.bar < 1 ||
    a.bar > 10000 ||
    !Number.isInteger(a.beat) ||
    a.beat < 1 ||
    a.beat > count
  )
    throw Error("Choose a bar and beat within this meter.");
  if (
    !Number.isSafeInteger(a.at) ||
    a.at < 0 ||
    (duration > 0 && a.at >= duration)
  )
    throw Error("Choose a time within the recording.");
  if ((a.meter || a.bpm !== undefined) && a.beat !== 1)
    throw Error("Change meter or tempo on the first beat of a bar.");
}

// A section boundary is itself a timed downbeat. Allocate pulse numbers
// before interpolating, so a change of meter never stretches earlier bars.
function sections(grid: Grid, duration: number) {
  let meter = grid.meter;
  const first = {
    bar: 1,
    beat: 1,
    at: grid.start,
    pulse: 0,
    meter,
    ms: interval(grid.bpm),
  };
  validate(first, pulses[meter], duration);
  if (!Object.hasOwn(pulses, meter)) throw Error("Choose a meter.");
  const marks = [first];
  let baseBar = 1,
    basePulse = 0;
  for (const a of [...grid.anchors].sort(
    (a, b) => a.bar - b.bar || a.beat - b.beat,
  )) {
    validate(a, pulses[meter], duration);
    const pulse = basePulse + (a.bar - baseBar) * pulses[meter] + a.beat - 1;
    const prev = marks[marks.length - 1];
    if (pulse <= prev.pulse || a.at <= prev.at)
      throw Error("Beats and their times must increase together.");
    prev.ms = (a.at - prev.at) / (pulse - prev.pulse);
    if (prev.ms < 1) throw Error("Leave at least 1 ms between beats.");
    if (a.meter) {
      if (!Object.hasOwn(pulses, a.meter)) throw Error("Choose a meter.");
      meter = a.meter;
      baseBar = a.bar;
      basePulse = pulse;
    }
    marks.push({
      ...a,
      pulse,
      meter,
      ms: a.bpm === undefined ? prev.ms : interval(a.bpm),
    });
  }
  return marks;
}

// Marks define the intervening tempo, even if an earlier nominal BPM
// differs. Editors and review tables must show the pulse the reader uses.
export function tempoSections(grid: Grid) {
  return sections(grid, 0).map(({ bar, beat, at, meter, ms }) => ({
    bar,
    beat,
    at,
    meter,
    bpm: Math.round(6000000 / ms) / 100,
  }));
}

// Recount the same performance without moving a single mark in time.
// A section boundary must still be a downbeat in the new count.
export function recount(grid: Grid, factor: 0.5 | 2): Grid | undefined {
  const anchors: Anchor[] = [];
  let meter = grid.meter,
    base = 1,
    oldBase = 1;
  for (const a of [...grid.anchors].sort(
    (a, b) => a.bar - b.bar || a.beat - b.beat,
  )) {
    const count = pulses[meter];
    const delta = ((a.bar - oldBase) * count + a.beat - 1) * factor;
    if (!Number.isInteger(delta)) return;
    const bar = base + Math.floor(delta / count),
      beat = 1 + (delta % count);
    if ((a.meter || a.bpm) && beat !== 1) return;
    const next = { ...a, bar, beat };
    if (a.bpm) next.bpm = a.bpm * factor;
    anchors.push(next);
    if (a.meter) {
      meter = a.meter;
      oldBase = a.bar;
      base = bar;
    }
  }
  return { ...grid, bpm: grid.bpm * factor, anchors };
}

// Division followed by multiplication can put an exact downbeat a few
// ulps after its timestamp. Keep real sub-millisecond positions intact.
function precise(value: number, scale = Math.abs(value)) {
  const integer = Math.round(value);
  return Math.abs(value - integer) <= 4 * Number.EPSILON * scale
    ? integer || 0
    : value;
}

export function measures(
  grid: Grid,
  duration: number,
  through: number,
): Measure[] {
  const marks = sections(grid, duration);
  const initial = interval(grid.bpm);
  const pickup = Math.ceil(
    precise(grid.start / (initial * pulses[grid.meter])),
  );
  const stop =
    duration > 0 ? duration : Math.max(through, marks[marks.length - 1].at) + 1;
  let pulse = -pickup * pulses[grid.meter],
    cursor = 0;
  function time(i: number) {
    if (i < 0)
      return precise(
        grid.start + i * initial,
        Math.max(grid.start, -i * initial),
      );
    while (cursor + 1 < marks.length && marks[cursor + 1].pulse <= i) cursor++;
    const mark = marks[cursor];
    const at = precise(mark.at + (i - mark.pulse) * mark.ms);
    // The fitted boundary belongs to its source millisecond. Use the
    // leading edge of that bin, never round or move a vocal onset. Audio,
    // manual marks and exact tempo projections keep fractional positions.
    return grid.cueResolution === "ms" ? Math.floor(at) : at;
  }
  const result: Measure[] = [];
  let start = time(pulse);
  while (start < stop) {
    if (result.length >= 10000)
      throw Error("That grid exceeds 10,000 bars. Check the tempo and times.");
    const count = pulses[marks[cursor].meter];
    const beats = [start],
      periods = [];
    for (let i = 0; i < count; i++) {
      // Preserve the fitted period: alternating 666 and 667 ms timestamps
      // at 90 BPM are not alternating tempo changes.
      periods.push(pulse < 0 ? initial : marks[cursor].ms);
      beats.push(time(++pulse));
    }
    const end = beats[count];
    result.push({
      number: result.length + 1 - pickup,
      start,
      end,
      beats,
      periods,
    });
    start = end;
  }
  return result;
}

export function measureAt(rows: Measure[], at: number) {
  let low = 0,
    high = rows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (at < rows[mid].end) high = mid;
    else low = mid + 1;
  }
  return low;
}
// The interval after this beat includes drift corrections between anchors.
// A 6/8 column is a dotted quarter, just as in the beat editor.
export function beatBpm(row: Measure, beat: number) {
  return Math.round(6000000 / row.periods[beat - 1]) / 100;
}

export function location(row: Measure, at: number) {
  const i = row.beats.findLastIndex((t) => t <= at);
  const fraction = (at - row.beats[i]) / (row.beats[i + 1] - row.beats[i]);
  return { beat: i + 1, x: (i + fraction) / (row.beats.length - 1) };
}
