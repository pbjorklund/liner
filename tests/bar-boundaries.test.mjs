import test from "node:test";
import assert from "node:assert/strict";
import {
  beatBpm,
  defaultGrid,
  location,
  measureAt,
  measures,
  pulses,
  tapTempo,
} from "../src/barGrid.ts";
import { paginate } from "../src/barRows.ts";
import { hitsFor, lyricLines, phrases } from "../src/barLyrics.ts";
import { estimateGrid } from "../src/barEstimate.ts";
import { dictionary } from "cmu-pronouncing-dictionary";
import { barPlayback, PlaybackClock } from "../src/playbackClock.ts";

// Compute the expected beat with integer arithmetic, independently of
// the reader's floating-point interpolation. Never round a nearby onset.
for (const [meter, count] of Object.entries(pulses)) {
  test(
    meter +
      ": integer millisecond beat boundaries belong to the following beat",
    () => {
      let checked = 0;
      for (let bpm = 60; bpm <= 190; bpm++) {
        const grid = { meter, bpm, start: 137, anchors: [] };
        const rows = measures(grid, 360000, 0);
        for (let n = 1; n < 600; n++) {
          if ((n * 60000) % bpm !== 0) continue;
          const at = 137 + (n * 60000) / bpm;
          if (at >= 360000) break;
          checked++;
          for (const delta of [-0.001, 0, 0.001]) {
            const expected = n - Number(delta < 0);
            const row = rows[measureAt(rows, at + delta)];
            const { beat, x } = location(row, at + delta);
            assert.equal(
              (row.number - 1) * count + beat - 1,
              expected,
              `${bpm} BPM at ${at + delta} ms`,
            );
            assert.ok(x >= 0 && x < 1);
          }
        }
      }
      assert.ok(checked > 5000);
    },
  );
}

test("metronome events include pickup, anchored and changing beats through empty bars", () => {
  const grid = {
    ...defaultGrid,
    start: 500,
    anchors: [
      { bar: 1, beat: 3, at: 1350 },
      { bar: 2, beat: 1, at: 2500, meter: "3/4", bpm: 100 },
      { bar: 3, beat: 1, at: 4300, meter: "6/8", bpm: 80 },
    ],
  };
  const page = paginate(grid, [], 5750, 0, 480, () => 10, 16);
  assert.deepEqual(
    page.events,
    [
      -1500, -1000, -500, 0, 500, 925, 1350, 1925, 2500, 3100, 3700, 4300, 5050,
      5800,
    ],
  );
  assert.deepEqual(
    page.rows.map((row) => row.cells.map((_, i) => beatBpm(row, i + 1))),
    [
      [120, 120, 120, 120],
      [141.18, 141.18, 104.35, 104.35],
      [100, 100, 100],
      [80, 80],
    ],
  );
  assert.deepEqual(location(page.rows[1], 1637.5), { beat: 3, x: 0.625 });
  assert.deepEqual(location(page.rows[3], 5050), { beat: 2, x: 0.5 });
});

test("rational downbeats don't create phantom pickups, trailing bars or sustain slivers", () => {
  const grid = { ...defaultGrid, bpm: 78 };
  const source = "[00:00]<00:00>still<02:00>\n[02:00]clear";
  const lines = lyricLines(source, undefined, 125000);
  const hits = hitsFor(lines, phrases(lines, {}), true, 0, 125000, grid);
  const page = paginate(grid, hits, 125000, 0, 360, () => 22, 16);
  assert.equal(page.rows[39].start, 120000);
  assert.deepEqual(
    page.rows[39].hits.map((h) => h.at),
    [120000],
  );
  assert.equal(page.rows[39].hits[0].fraction, 0);
  assert.equal(page.rows[39].sustain, undefined);
  assert.equal(
    page.events.filter((t) => Math.abs(t - 120000) < 0.001).length,
    1,
  );
  for (const bpm of [78, 84, 108, 116, 132, 147, 156]) {
    const count = bpm,
      end = 240000;
    const rows = measures({ ...grid, bpm }, end, 0);
    assert.equal(rows.length, count);
    const pickup = measures({ ...grid, bpm, start: end }, end + 1, 0);
    assert.equal(pickup[0].start, 0);
    assert.equal(pickup.length, count + 1);
  }
});

test("the editor rejects anchors which imply a sub-millisecond beat", () => {
  for (const anchor of [
    { bar: 2, beat: 1, at: 1 },
    { bar: 999, beat: 2, at: 2000 },
  ]) {
    assert.throws(
      () => measures({ ...defaultGrid, anchors: [anchor] }, 0, 0),
      /at least 1 ms/,
    );
  }
  assert.equal(
    measures({ ...defaultGrid, anchors: [{ bar: 2, beat: 1, at: 4 }] }, 8, 0)[0]
      .end,
    4,
  );
  assert.throws(
    () =>
      measures(
        { ...defaultGrid, anchors: [{ bar: 2, beat: 2, at: 2000, bpm: 120 }] },
        0,
        0,
      ),
    /first beat/,
  );
  assert.throws(
    () =>
      measures(
        {
          ...defaultGrid,
          anchors: [{ bar: 2, beat: 1, at: 2000, meter: "5/4" }],
        },
        0,
        0,
      ),
    /meter/,
  );
  assert.equal(tapTempo([0, 500, 500, 1000]), undefined);
});

test("unknown duration follows the last supplied end and wraps a long grapheme run without moving the next onset", () => {
  const long = "e\u0301".repeat(16);
  const lines = lyricLines(
    "[00:00]<00:00>" + long + " <00:00.1>sun<00:09.2>",
    undefined,
    0,
  );
  const hits = hitsFor(lines, phrases(lines, {}, null), true, 0, 0);
  const page = paginate(
    defaultGrid,
    hits,
    0,
    0,
    160,
    (s) => s.normalize("NFC").length * 10,
    14,
  );
  assert.equal(page.rows.length, 5);
  assert.equal(page.rows[0].hits[0].units[0].word, long);
  assert.ok(page.rows[0].hits[1].lane >= 5);
  assert.equal(page.rows[0].hits[1].at, 100);
  assert.equal(page.rows.at(-1).sustain.until, 9200);
  assert.ok(page.events.includes(9200));
});

test("sampled tempo covers the entire recording without losing exact bar boundaries", () => {
  const lines = Array.from({ length: 650 }, (_, i) => ({
    line: i,
    at: 250 + i * 2000,
    text: "echo " + (i % 4),
    segments: [],
  }));
  assert.deepEqual(estimateGrid(lines, "", 0).grid, {
    ...defaultGrid,
    start: 250,
  });
});

test("out-of-order marks in a single bar refit the right pulses and reject impossible positions", () => {
  const anchors = [
    { bar: 1, beat: 4, at: 1650 },
    { bar: 1, beat: 2, at: 450 },
  ];
  assert.deepEqual(
    measures({ ...defaultGrid, anchors }, 5000, 0)[0].beats,
    [0, 450, 1050, 1650, 2250],
  );
  assert.equal(anchors[0].beat, 4);
  for (const patch of [
    { bar: 0 },
    { bar: 10001 },
    { bar: 1.5 },
    { beat: 0 },
    { beat: 5 },
    { beat: 1.5 },
    { at: 1.5 },
    { at: -1 },
    { at: 5000 },
  ]) {
    const grid = {
      ...defaultGrid,
      anchors: [{ bar: 2, beat: 1, at: 2300, ...patch }],
    };
    assert.throws(() => measures(grid, 5000, 0), /Choose/);
  }
  assert.throws(
    () => measures({ ...defaultGrid, meter: "5/4" }, 5000, 0),
    /meter/,
  );
});

test("a single line can suggest a pulse at half or double speed, but irregular starts cannot", () => {
  for (const [step, bpm] of [
    [120, 125],
    [820, 146.34],
  ]) {
    const segments = Array.from({ length: 4 }, (_, i) => ({
      from: i * 2,
      at: i * step,
    }));
    const line = { line: 0, at: 0, text: "a b c d", segments };
    assert.equal(estimateGrid([line], "", 0).grid.bpm, bpm);
    segments[1].at = 175;
    segments[2].at = 470;
    segments[3].at = 900;
    assert.equal(estimateGrid([line], "", 0).basis, "fallback");
  }
  const lines = Array.from({ length: 35 }, (_, i) => ({
    line: i,
    at: 1000 * i,
    text: "verse " + i,
    segments: [],
  }));
  lines[2].text = " ";
  lines[3].text = "...";
  const grid = estimateGrid(lines, "", 31000);
  assert.deepEqual(grid, { grid: defaultGrid, basis: "lyrics" });
  assert.deepEqual(estimateGrid([], "[bpm:92]", 0).grid, {
    ...defaultGrid,
    bpm: 92,
  });
});

test("a supplied cut in a long word replaces only the nearest proposed boundary", () => {
  for (const [text, expected] of [
    ["r<00:01.500>efrigerator", ["r", "efrig", "e", "ra", "tor"]],
    ["overwh<00:01.5>elmed", ["o", "verwh", "elmed"]],
  ]) {
    const lines = lyricLines("[00:01]" + text, undefined, 9000);
    const parts = phrases(lines, {}, dictionary);
    assert.deepEqual(
      parts[0].units.map((s) => s.word),
      expected,
    );
    assert.equal(parts[0].units.find((u) => u.at !== undefined).at, 1500);
  }
});

test("no clock means no live position even when a player advertises playback", () => {
  const clock = new PlaybackClock();
  const track = {
    playing: true,
    id: "song",
    title: "test",
    artist: "a",
    album: "b",
    duration: 6000,
    position: 5000,
    bpm: 137,
  };
  clock.update(track, 100);
  assert.equal(barPlayback(track).read(200), undefined);
  assert.equal(barPlayback(track).playing, false);
  assert.equal(barPlayback(track, clock).read(200), 5100);
  assert.equal(barPlayback(track, clock).read(4000), 6000);
  const lost = barPlayback({ ...track, positionKnown: false }, clock);
  assert.equal(lost.read(200), undefined);
  assert.equal(lost.playing, false);
  assert.equal(lost.bpm, 137);
});
