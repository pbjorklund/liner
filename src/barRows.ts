import {
  location,
  measureAt,
  measures,
  type Grid,
  type Measure,
} from "./barGrid.ts";
import { release, type Hit } from "./vocalTimeline.ts";

export type Placed = Hit & {
  beat: number;
  fraction: number;
  x: number;
  lane: number;
  width: number;
};
type Cell = { hits: Placed[]; scale: number };
type Hold = { from: number; until: number };
export type Row = Measure & {
  top: number;
  height: number;
  scale: number;
  hits: Placed[];
  cells: Cell[];
  sustain?: Hold;
  shading: { left: number; right: number }[];
};
export type Page = {
  rows: Row[];
  height: number;
  font: number;
  leading: number;
  width: number;
  inset: number;
  events: number[];
  places: Map<string, number>;
};

function blank(row: Measure): Row {
  const cells = row.beats.slice(1).map(() => ({ hits: [], scale: 1 }));
  return { ...row, hits: [], cells, shading: [], top: 0, height: 0, scale: 1 };
}

type MeasureText = (text: string) => number;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function size(hit: Placed, max: number, measure: MeasureText) {
  const text =
    hit.units
      .map((u) => u.text)
      .join("")
      .trimEnd() + (hit.continues ? "‐" : "");
  const width = measure(text) + hit.units.length * 0.5;
  if (width <= max) return { width, lines: 1 };
  // Wrapping a very long spelling is local to this cell. A visual wrap
  // never creates a new onset, changes a bar, or cuts a grapheme.
  let used = 0,
    lines = 1;
  for (const { segment } of graphemes.segment(text)) {
    const w = measure(segment);
    if (used && used + w > max) {
      lines++;
      used = 0;
    }
    used += w;
  }
  return { width: max, lines };
}

// Starting with the leftmost feasible positions, center each label on
// its onset as far as the next label allows.
function center(line: Placed[], available: number, gap: number) {
  let right = available;
  for (let i = line.length - 1; i >= 0; i--) {
    const hit = line[i];
    const ideal = hit.fraction * available - hit.width / 2;
    hit.x = Math.max(hit.x, Math.min(ideal, right - hit.width));
    right = hit.x - gap;
  }
}

// Match the button's white-space: nowrap. Nonbreaking and other wide
// spaces take up room even at the end of a syllable.
function naturalWidth(hit: Placed, measure: MeasureText) {
  let width = hit.continues ? measure("‐") : 0;
  for (const unit of hit.units) {
    const text = unit.text.replace(/[ \t\n\r]+/g, " ").replace(/^ | $/g, "");
    width += measure(text) + 0.5;
  }
  return width;
}

// Zoom a whole bar together up to the point where its busiest beat fills
// its column. Below normal size, condense only the beats that need it.
function fitRow(
  row: Row,
  available: number,
  gap: number,
  measure: MeasureText,
  zoom: number,
) {
  row.scale = row.hits.length ? zoom : 1;
  for (const cell of row.cells) {
    if (!cell.hits.length) continue;
    let total = gap * (cell.hits.length - 1);
    for (const hit of cell.hits) {
      hit.width = naturalWidth(hit, measure);
      total += hit.width;
    }
    cell.scale = available / total;
    row.scale = Math.min(row.scale, Math.max(1, cell.scale));
  }
  for (const cell of row.cells) {
    cell.scale = Math.min(cell.scale, row.scale);
    const spacing = gap * cell.scale;
    let left = 0;
    for (const hit of cell.hits) {
      hit.x = left;
      hit.width *= cell.scale;
      left += hit.width + spacing;
    }
    center(cell.hits, available, spacing);
  }
}
function place(
  cell: Cell,
  available: number,
  gap: number,
  measure: MeasureText,
) {
  let lane = 0,
    right = 0;
  const line: Placed[] = [];
  for (const hit of cell.hits) {
    const { width, lines } = size(hit, available, measure);
    const anchor = hit.fraction * available;
    const prev = line.at(-1);
    if (
      prev &&
      (right > anchor ||
        right + width > available ||
        hit.at === prev.at ||
        lines > 1)
    ) {
      center(line, available, gap);
      line.length = 0;
      right = 0;
      lane++;
    }
    hit.x = Math.max(right, anchor - width);
    hit.width = width;
    hit.lane = lane;
    lane += lines - 1;
    right = hit.x + width + gap;
    line.push(hit);
  }
  center(line, available, gap);
  return lane + 1;
}

// Carry the known interval, not a second copy of the word. Merging
// intersecting fills keeps long, overlapping notes linear in song length.
function shade(row: Row, at: number, until: number) {
  const left = at <= row.start ? 0 : location(row, at).x;
  const right = until >= row.end ? 1 : location(row, until).x;
  const previous = row.shading.at(-1);
  if (previous && previous.right >= left)
    previous.right = Math.max(previous.right, right);
  else row.shading.push({ left, right });
}
function holds(rows: Row[]) {
  let carry: Hold | undefined;
  for (const [from, row] of rows.entries()) {
    if (carry && carry.until > row.start) {
      row.sustain = carry;
      shade(row, row.start, carry.until);
    }
    for (const hit of row.hits) {
      const until = hit.end ?? hit.handoff;
      if (until === undefined || until <= row.end) continue;
      shade(row, hit.at, until);
      if (!carry || until > carry.until) carry = { from, until };
    }
  }
}
function index(rows: Row[], hits: Hit[]) {
  const places = new Map<string, number>();
  // A beat can cross a sustained syllable or a rest without a lyric event.
  const events = new Set<number>();
  for (const row of rows) for (const beat of row.beats) events.add(beat);
  for (const hit of hits) {
    const idx = measureAt(rows, hit.at),
      row = rows[idx];
    if (!row) continue;
    const { beat, x } = location(row, hit.at);
    const fraction = x * row.cells.length - (beat - 1);
    const placed = { ...hit, beat, fraction, x: 0, lane: 0, width: 0 };
    row.hits.push(placed);
    row.cells[beat - 1].hits.push(placed);
    events.add(hit.at);
    events.add(release(hit));
    for (const unit of hit.units) places.set(unit.id, idx);
  }
  return { places, events: [...events].sort((a, b) => a - b) };
}
export function paginate(
  grid: Grid,
  hits: Hit[],
  duration: number,
  through: number,
  width: number,
  widthOf: MeasureText,
  font: number,
  fitZoom?: number,
): Page {
  const last = hits.reduce(
    (max, h) => Math.max(max, h.at, h.end === undefined ? 0 : h.end - 1),
    through,
  );
  const rows = measures(grid, duration, last).map(blank);
  const timeline = index(rows, hits);
  holds(rows);
  const inset = Math.round(Math.min(font * 0.65, width / (fitZoom ? 100 : 65)));
  const leading = Math.ceil(font * 1.35);
  const cache = new Map<string, number>();
  function measure(text: string) {
    let value = cache.get(text);
    if (value === undefined) {
      value = widthOf(text);
      cache.set(text, value);
    }
    return value;
  }
  let height = 0;
  for (const row of rows) {
    const available = Math.max(
      1,
      Math.floor(width / row.cells.length) - 2 * inset - 1,
    );
    let lanes = 1;
    if (fitZoom) fitRow(row, available, font * 0.22, measure, fitZoom);
    else {
      for (const cell of row.cells)
        lanes = Math.max(lanes, place(cell, available, font * 0.14, measure));
    }
    row.top = height;
    row.height =
      Math.ceil((lanes * leading + 2 * Math.round(font * 0.3)) * row.scale) + 1;
    height += row.height;
  }
  return { ...timeline, rows, height, font, leading, width, inset };
}

export function floorIndex<T>(
  items: T[],
  value: number,
  position: (item: T) => number,
) {
  let low = 0,
    high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (position(items[mid]) <= value) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low - 1);
}
