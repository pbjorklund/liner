import test from "node:test";
import assert from "node:assert/strict";
import { estimateGrid } from "../src/barEstimate.ts";
import { defaultGrid } from "../src/barGrid.ts";
import { lyricLines, phrases, hitsFor } from "../src/barLyrics.ts";
import { paginate } from "../src/barRows.ts";

function passage(starts, offsets = []) {
  return starts.map((at, line) => ({
    at,
    line,
    text: "a b c d e f",
    segments: offsets.map((n, i) => ({ from: i * 2, at: n + at })),
  }));
}

test("meter follows repeated word placements and line starts, not a fixed tempo", () => {
  for (const [meter, bpm, period, offsets, beats] of [
    ["4/4", 96, 2500, [0, 625, 1250, 1875], 4],
    ["3/4", 120, 1500, [0, 500, 1000], 3],
    ["6/8", 100, 1200, [0, 200, 400, 600, 800, 1000], 2],
  ]) {
    const lines = passage(
      [0, 1, 2, 4].map((i) => 350 + i * period),
      offsets,
    );
    const { grid, basis } = estimateGrid(lines, "", 14000);
    assert.equal(basis, "lyrics");
    assert.deepEqual(grid, { meter, bpm, start: 350, anchors: [] });
    const hits = hitsFor(lines, phrases(lines, {}), true, 0, 14000);
    const page = paginate(
      grid,
      hits,
      14000,
      0,
      320,
      (text) => text.length * 8,
      14,
    );
    assert.equal(page.rows[1].cells.length, beats);
    assert.equal(page.rows[4].cells.length, beats);
    assert.equal(page.rows[4].hits.length, 0);
    assert.deepEqual(
      page.rows.flatMap((row) => row.hits.map((hit) => hit.at)),
      hits.map((hit) => hit.at),
    );
  }
});

test("phase ignores a pickup, duplicates and a missing line without manufacturing word times", () => {
  const lines = passage([80, 430, 2930, 2930, 5430, 7930, 10430, 15430]);
  assert.deepEqual(estimateGrid(lines, "", 0).grid, {
    meter: "4/4",
    bpm: 96,
    start: 430,
    anchors: [],
  });
  const noisy = estimateGrid(
    passage([430, 2942, 5412, 7935, 10430, 15435]),
    "",
    0,
  );
  // A line a few ms early must not land next to its predecessor and
  // leave the entire following bar blank. Original timestamps stay intact.
  const times = [430, 2942, 5412, 7935, 10430, 15435];
  const cues = passage(times);
  const hits = hitsFor(cues, phrases(cues, {}), true, 0, 18000, noisy.grid);
  const layout = paginate(
    noisy.grid,
    hits,
    18000,
    0,
    320,
    (text) => text.length * 8,
    14,
  );
  assert.deepEqual(
    layout.rows
      .slice(1, 8)
      .map((row) =>
        row.hits
          .filter((hit) => hit.origin !== "estimated")
          .map((hit) => hit.at),
      ),
    [[430], [2942], [5412], [7935], [10430], [], [15435]],
  );
  assert.equal(layout.rows[6].hits.length, 0);
  assert.ok(Math.abs(noisy.grid.start - 430) < 25);
  assert.ok(Math.abs(noisy.grid.bpm - 96) < 0.3);
  assert.ok(lines.every((line) => line.segments.length === 0));
  assert.equal(
    estimateGrid(passage([0], [0, 625, 1250, 1875]), "", 0).grid.bpm,
    96,
  );
});

// Each phrase slips later on successive lines, then resets at the refrain.
// A fit based on neighbouring gaps alone locks to that slip, not the tempo.
function repeated(bpm, count = 112) {
  const period = 240000 / bpm;
  return Array.from({ length: count }, (_, i) => {
    const part = i % 16;
    const shift = part * 22 + (part === 7 ? 400 : 0);
    const jitter = [5, -22, 13, 9, 0, -12, 7][i % 7];
    const at = Math.round(430 + i * period + shift + jitter);
    return { text: "Paper birds " + part, line: i, at, segments: [] };
  }).filter((l) => l.line % 17 !== 4);
}

test("the tempo holds through repeated phrases across the recording, including fractional BPM", () => {
  for (const bpm of [96, 108, 116.5, 124.25, 145]) {
    const lines = repeated(bpm);
    const { grid } = estimateGrid(lines, "", 0);
    assert.equal(grid.meter, "4/4");
    const drift = Math.abs((grid.bpm / bpm - 1) * lines.at(-1).at);
    assert.ok(drift < 75, `${bpm} fitted as ${grid.bpm}: ${drift} ms drift`);
    assert.equal(estimateGrid(lines, "", 0, 107.82).grid.bpm, 107.82);
    assert.equal(
      estimateGrid(lines, "[bpm:118.61]", 0, 107.82).grid.bpm,
      118.61,
    );
  }
});

test("a late opening occurrence cannot bias every repeat, and alternating half-bar accents don't cancel", () => {
  for (const bpm of [86, 114, 156]) {
    const period = 240000 / bpm;
    for (const alternate of [true, false]) {
      const starts = Array.from({ length: 80 }, (_, i) =>
        Math.round(
          500 +
            i * period +
            (alternate ? ((i % 2) * period) / 2 : i === 0 ? 380 : 0),
        ),
      );
      const lines = passage(starts);
      if (alternate)
        for (const line of lines) line.text += " " + (line.line % 16);
      const { grid } = estimateGrid(lines, "", 0);
      assert.ok(
        Math.abs(grid.bpm - bpm) < 0.04,
        `${bpm} fitted as ${grid.bpm}`,
      );
    }
  }
});

test("jitter does not give the half-time grid double the tolerance", () => {
  let seed = 459948384;
  const random = () =>
    (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
  const starts = Array.from({ length: 80 }, (_, i) =>
    Math.round(500 + (i * 240000) / 156 + (random() - 0.5) * 300),
  );
  const lines = passage(starts).filter((_, i) => !i || random() > 0.09);
  for (const l of lines) l.text += " " + (l.line % 16);
  const { grid } = estimateGrid(lines, "", 0);
  assert.ok(Math.abs(grid.bpm - 156) < 0.2);
});

test("local tags win over player metadata and are never lyrics; sparse data has an explicit fallback", () => {
  const source =
    "[bpm:96]\n[meter:3/4]\n[offset:+50]\n[00:00.250]Cold glow\n[00:02.125]Slow flow";
  const lines = lyricLines(source, undefined, 9000);
  assert.deepEqual(
    lines.map((line) => line.text),
    ["Cold glow", "Slow flow"],
  );
  assert.deepEqual(estimateGrid(lines, source, 9000, 105), {
    basis: "metadata",
    grid: { meter: "3/4", bpm: 96, start: 200, anchors: [] },
  });
  assert.equal(estimateGrid(lines, "", 9000, 105).grid.bpm, 105);
  for (const stamps of [[], [100], [100, 430, 60000]]) {
    assert.deepEqual(
      estimateGrid(passage(stamps), "[bpm:9999]\n[meter:9/0]", 9000, -1),
      {
        grid: defaultGrid,
        basis: "fallback",
      },
    );
  }
});
