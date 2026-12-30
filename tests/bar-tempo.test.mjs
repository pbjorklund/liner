import test from "node:test";
import assert from "node:assert/strict";
import { estimateGrid } from "../src/barEstimate.ts";
import {
  beatBpm,
  location,
  measures,
  measureAt,
  defaultGrid,
} from "../src/barGrid.ts";
import { hitsFor, phrases } from "../src/barLyrics.ts";
import { fitTempoMap } from "../src/tempoMap.ts";
import { random } from "./beat-fixture.mjs";

function passage(
  tempos,
  { start = 300, count = 8, beats = 4, words = false, jitter = 0 } = {},
) {
  const rng = random();
  const lines = [];
  let time = start;
  for (const bpm of tempos) {
    const ms = 60000 / bpm;
    for (let i = 0; i < count; i++) {
      const at = Math.round(time + jitter * rng());
      const segments = words
        ? Array.from({ length: beats }, (_, j) => ({
            from: j * 2,
            at: Math.round(time + ms * j),
          }))
        : [];
      lines.push({ text: "a b c d", line: lines.length, at, segments });
      time += ms * beats;
    }
  }
  return lines;
}

function near(actual, expected, tolerance = 0.01) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} should be within ${tolerance} of ${expected}`,
  );
}

function checkMap(grid, tempos, count, offset, tolerance) {
  assert.equal(grid.anchors.length, tempos.length - 1);
  const rows = measures(grid, 0, 500000);
  let at = offset;
  for (const [section, bpm] of tempos.entries()) {
    const index = measureAt(rows, Math.round(at) + tolerance);
    const first = rows[index];
    near(first.start, at, tolerance);
    near(beatBpm(first, 1), bpm, tolerance === 1 ? 0.02 : 0.3);
    assert.equal(first.number, 1 + section * count);
    if (section) {
      assert.equal(measureAt(rows, first.start - 0.01), index - 1);
      assert.equal(measureAt(rows, first.start), index);
      assert.equal(rows[index - 1].end, first.start);
    }
    at += (count * 240000) / bpm;
  }
}

test("sustained switches fit a continuous map, with or without word cues or a tagged opening tempo", () => {
  const tempos = [120, 90, 120];
  for (const words of [false, true])
    for (const source of ["", "[bpm:120]"]) {
      const lines = passage(tempos, { words });
      const { basis, grid } = estimateGrid(
        lines,
        source,
        55000,
        source ? 99 : undefined,
      );
      assert.equal(basis, "sections");
      assert.equal(grid.meter, "4/4");
      checkMap(grid, tempos, 8, 300, 1);
    }
});

test("whole-millisecond cues keep their beat through fractional periods without moving an onset or varying BPM", () => {
  for (const tempos of [
    [95, 125],
    [120, 90, 120],
    [110, 105, 95],
  ]) {
    const lines = passage(tempos, { start: 0, words: true });
    const original = lines.flatMap((l) => l.segments.map((s) => s.at));
    const { grid, basis } = estimateGrid(lines, "", 0);
    assert.equal(basis, "sections");
    const hits = hitsFor(lines, phrases(lines, {}), true, 0, 0, grid);
    assert.deepEqual(
      hits.map((h) => h.at),
      original,
    );
    const rows = measures(grid, 0, original.at(-1));
    for (const [i, at] of original.entries()) {
      const row = rows[measureAt(rows, at)],
        beat = (i % 4) + 1;
      assert.equal(row.number, Math.floor(i / 4) + 1);
      assert.equal(location(row, at).beat, beat);
      assert.equal(beatBpm(row, beat), tempos[Math.floor(i / 32)]);
      const boundary = row.beats[beat - 1];
      assert.ok(at - boundary < 2);
      if (i === 0) continue;
      const early = boundary - 0.001;
      const prior = rows[measureAt(rows, early)];
      assert.equal(location(prior, early).beat, beat === 1 ? 4 : beat - 1);
    }
  }
});

test("a pickup, silent bars, staggered entrances and late cues don't move supplied or corrected syllables", () => {
  const lines = passage([96, 120], {
    start: 7600,
    count: 12,
    words: true,
    jitter: 24,
  }).filter((l) => ![6, 7, 18].includes(l.line));
  lines.unshift({ line: 99, at: 7290, segments: [], text: "up" });
  lines.splice(5, 0, { ...lines[4], line: 100, text: "echo" });
  const before = structuredClone(lines);
  const { basis, grid } = estimateGrid(lines, "[meter:4/4]", 64000);
  assert.equal(basis, "sections");
  near(grid.start, 100, 35);
  near(grid.bpm, 96, 0.2);
  assert.equal(grid.anchors[0].bar, 16);
  near(grid.anchors[0].at, 37600, 35);
  const hits = hitsFor(
    lines,
    phrases(lines, { "1:2": { at: 8291 } }),
    true,
    0,
    64000,
    grid,
  );
  assert.ok(hits.some((h) => h.at === 8291 && h.origin === "marked"));
  assert.ok(hits.some((h) => h.at === 37600));
  assert.deepEqual(lines, before);
});

test("a change of flow, line breaks or vocal phase alone isn't a change of beat", () => {
  for (const bpm of [90, 120]) {
    const lines = passage([bpm, bpm], { words: true });
    const more = lines.slice(0, 8);
    for (const l of lines.slice(8)) {
      const half = Math.round(l.at + 120000 / bpm);
      more.push(
        { ...l, segments: l.segments.slice(0, 2) },
        { ...l, at: half, segments: l.segments.slice(2) },
      );
    }
    for (const example of [
      more,
      more.map((l) => ({ ...l, segments: [] })),
      passage([bpm, (bpm * 4) / 3]),
      passage([bpm, bpm / 2]),
      passage([bpm, bpm * 2]),
    ]) {
      const { grid } = estimateGrid(example, "", 0);
      assert.equal(grid.meter, "4/4");
      near(grid.bpm, bpm);
      assert.deepEqual(grid.anchors, []);
    }
  }
  const staggered = passage([120, 120], { count: 16, words: true });
  for (const l of staggered.slice(12, 24)) l.at += 150;
  assert.deepEqual(estimateGrid(staggered, "[bpm:120]", 0).grid.anchors, []);
  for (const l of staggered.slice(12, 24)) l.at -= 150;
  for (const l of staggered.slice(8, 24))
    l.segments = Array.from({ length: 12 }, (_, i) => ({
      from: i,
      at: l.at + Math.round((i * 500) / 3),
    }));
  assert.equal(estimateGrid(staggered, "", 0).basis, "lyrics");
});

test("three short phrases per bar don't turn a triplet flow into a tempo change", () => {
  for (const bpm of [96, 120]) {
    const lines = passage([bpm, bpm, bpm], { count: 12 });
    const triplets = lines.flatMap((line, i) =>
      i < 12 || i >= 24
        ? [line]
        : [0, 1, 2].map((j) => ({
            ...line,
            at: Math.round(line.at + (j * 80000) / bpm),
          })),
    );
    const { grid } = estimateGrid(triplets, "", 0);
    near(grid.bpm, bpm);
    assert.deepEqual(grid.anchors, []);
  }
});

test("odd eighth-note and triplet groupings don't count as new beats, even with repeated inline stamps", () => {
  for (const length of [1.5, 2.5, 8 / 3, 3.5, 4.5, 5.5]) {
    for (const jitter of [0, 50]) {
      const lines = passage([120, 480 / length, 120], { count: 12, jitter });
      for (const l of lines) l.segments = [{ at: l.at, from: 0 }];
      const { grid } = estimateGrid(lines, "", 0);
      near(grid.bpm, 120, jitter ? 0.5 : 0.01);
      assert.deepEqual(grid.anchors, []);
    }
  }
});

test("three-beat lines don't hide a later beat switch or change the count after it", () => {
  // Twelve three-beat phrases occupy nine bars, not twelve faster bars.
  const lines = passage([120, 160, 120, 90, 120], { count: 12 });
  const { grid } = estimateGrid(lines, "[bpm:120]", 0);
  assert.deepEqual(
    grid.anchors.map((a) => [a.bar, a.at, Math.round(a.bpm)]),
    [
      [34, 66300, 90],
      [46, 98300, 120],
    ],
  );
  const verse = passage([120, 90, 135, 90, 120], { count: 12 });
  const mapped = estimateGrid(verse, "", 0).grid;
  assert.deepEqual(
    mapped.anchors.map((a) => [a.bar, Math.round(a.bpm)]),
    [
      [13, 90],
      [45, 120],
    ],
  );
});

test("judge an eight-bar switch by its own word cues, not by the length of the rest of the track", () => {
  const lines = passage([120], { count: 64, words: true });
  const middle = passage([96], { start: 128300, words: true });
  const end = passage([120], { start: 148300, count: 64, words: true });
  const { grid, basis } = estimateGrid(
    [...lines, ...middle, ...end],
    "[bpm:120]",
    0,
  );
  assert.equal(basis, "sections");
  assert.deepEqual(
    grid.anchors.map((a) => [a.bar, a.at, Math.round(a.bpm)]),
    [
      [65, 128300, 96],
      [73, 148300, 120],
    ],
  );
});

test("word timestamps can distinguish two tempos from shorter phrases, but conflicting metadata wins", () => {
  const lines = passage([90, 120], { words: true });
  const { grid, basis } = estimateGrid(lines, "", 0, 90);
  assert.equal(basis, "sections");
  checkMap(grid, [90, 120], 8, 300, 1);
  const conflict = estimateGrid(lines, "[bpm:112]\n[meter:4/4]", 0, 90);
  assert.equal(conflict.basis, "metadata");
  assert.equal(conflict.grid.bpm, 112);
  assert.deepEqual(conflict.grid.anchors, []);
});

test("triple and compound meters count their own pulses through a change", () => {
  for (const [meter, beats] of [
    ["3/4", 3],
    ["6/8", 2],
  ]) {
    const lines = passage([100, 90], { beats, words: true });
    const { basis, grid } = estimateGrid(lines, `[meter:${meter}]`, 0);
    assert.equal(basis, "sections");
    assert.equal(grid.meter, meter);
    assert.equal(grid.anchors[0].bar, 9);
    assert.equal(grid.anchors[0].at, 300 + 8 * beats * 600);
    near(grid.anchors[0].bpm, 90);
  }
});

test("a long steady recording resists timing noise; sustained changes survive the same noise", () => {
  const steady = estimateGrid(
    passage([120, 120], { count: 32, jitter: 100 }),
    "",
    0,
  );
  assert.deepEqual(steady.grid.anchors, []);
  const changed = estimateGrid(
    passage([120, 90], { count: 32, jitter: 100 }),
    "",
    0,
  );
  assert.equal(changed.basis, "sections");
  checkMap(changed.grid, [120, 90], 32, 300, 100);
});

test("short passages, unusable evidence and invalid maps don't invent sections", () => {
  assert.deepEqual(estimateGrid([], "", 0), {
    grid: defaultGrid,
    basis: "fallback",
  });
  assert.deepEqual(
    estimateGrid(passage([120, 90], { count: 3 }), "", 0).grid.anchors,
    [],
  );
  const irregular = passage([120, 90]);
  irregular[6].at += 700;
  irregular[9].at += 800;
  irregular[11].at += 1100;
  assert.deepEqual(estimateGrid(irregular, "", 0).grid.anchors, []);
  const ticks = Array.from({ length: 8 }, (_, i) => ({
    at: 2000 * i + 50,
    pulse: i * 4,
  }));
  assert.equal(fitTempoMap(ticks.slice(0, 3), "4/4", 0, 55), undefined);
  assert.equal(fitTempoMap(ticks, "4/4", 42, 55), undefined);
  assert.equal(
    fitTempoMap(
      ticks.map((t) => ({ ...t, at: t.at * 10 })),
      "4/4",
      0,
      55,
    ),
    undefined,
  );
  const long = Array.from({ length: 2049 }, (_, i) => ({
    at: Math.min(i, 1024) * 2000 + Math.max(i - 1024, 0) * 2400,
    pulse: i * 4,
  }));
  assert.equal(fitTempoMap(long, "4/4", 0, 55).anchors[0].bar, 1025);
});
