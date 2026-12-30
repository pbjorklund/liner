import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultGrid,
  tempoSections,
  recount,
  measures,
  beatBpm,
} from "../src/barGrid.ts";
import { detectBeats } from "../src/audioBeat.ts";
import { sampleRate } from "../src/audioOnsets.ts";
import { recordingMap } from "../src/recording.ts";
import { drums, offbeatKicks, random } from "./beat-fixture.mjs";

function check(signal, guide, expected, tolerance = 0.03) {
  const map = detectBeats(signal, guide);
  assert.ok(map, "expected a supported map");
  const sections = tempoSections(map.grid);
  assert.equal(sections.length, expected.length);
  const rows = measures(map.grid, 0, (signal[0].length * 1000) / sampleRate);
  for (const [index, [bar, at, bpm]] of expected.entries()) {
    const section = sections[index];
    assert.equal(section.bar, bar);
    assert.equal(section.beat, 1);
    assert.ok(Math.abs(section.at - at) <= 8, `${section.at} vs ${at}`);
    assert.ok(
      Math.abs(section.bpm - bpm) <= tolerance,
      `${section.bpm} vs ${bpm}`,
    );
    const row = rows.find((r) => r.number === bar);
    assert.equal(section.bpm, beatBpm(row, 1));
    assert.equal(row.start, section.at);
  }
  assert.ok(map.hits <= map.total && map.hits >= 0.9 * map.total);
  assert.ok(map.medianError <= 7);
}

test("syncopated audio: track the cut, return and a larger jump on the correct bars", () => {
  check([drums([120, 90, 120], { bars: 6, start: 80 })], defaultGrid, [
    [1, 80, 120],
    [7, 12080, 90],
    [13, 28080, 120],
  ]);
  check([drums([88, 140])], defaultGrid, [
    [1, 110, 88],
    [9, 21928, 140],
  ]);
  check([drums([95, 97])], defaultGrid, [
    [1, 110, 95],
    [9, 20321, 97],
  ]);
});

test("a silent downbeat still belongs to the new tempo, whether the beat speeds up or slows down", () => {
  for (const [before, after] of [
    [120, 96],
    [90, 110],
    [96, 120],
    [120, 90],
  ]) {
    const audio = drums([before, after]);
    const cut = 110 + (32 * 60000) / before;
    const time = (ms) => Math.round((ms * sampleRate) / 1000);
    // Drop every sound on the first beat of the new section.
    audio.fill(0, time(cut - 6), time(cut + 60000 / after - 6));
    check([audio], defaultGrid, [
      [1, 110, before],
      [9, cut, after],
    ]);
  }
});

test("don't choose a bar for a change hidden by a full measure of silence", () => {
  const audio = drums([120, 96]);
  const cut = 110 + 8 * 2000;
  audio.fill(0, (cut - 6) * 16, (cut + 2500 - 6) * 16);
  assert.equal(detectBeats([audio], defaultGrid), undefined);
});

test("loud anticipations and a changing subdivision cannot pull a steady beat out of phase", () => {
  for (const bpm of [92, 145]) {
    const map = detectBeats([offbeatKicks(bpm, 109, 5)], defaultGrid);
    assert.ok(map);
    assert.deepEqual(map.grid.anchors, []);
    assert.ok(Math.abs(map.grid.start - 109) < 8);
    assert.ok(Math.abs(map.grid.bpm - bpm) < 0.03);
    assert.ok(map.medianError <= 5);
  }
  const audio = drums([145, 145, 145], {
    hats: [2, 3, 2],
    noise: 0.025,
    jitter: 5,
  });
  check([audio], defaultGrid, [[1, 110, 145]]);
});

test("double and triplet hats over a backbeat don't change the pulse; a simultaneous real change survives", () => {
  const options = { hats: [2, 4], noise: 0.03, jitter: 6 };
  for (const [bpm, hats] of [
    [94, [2, 4]],
    [110, [2, 3]],
  ]) {
    const audio = drums([bpm, bpm], { ...options, hats });
    check([audio], { ...defaultGrid, bpm }, [[1, 110, bpm]]);
  }
  check([drums([120, 96], options)], defaultGrid, [
    [1, 110, 120],
    [9, 16110, 96],
  ]);
});

test("fractional tempo and opposite-polarity stereo survive without waveform cancellation", () => {
  const signal = drums([93.5], { start: 0 });
  check([signal, signal.map((x) => -x)], defaultGrid, [[1, 0, 93.5]]);
});

test("reject silence, sparse and unmetered sounds, random dense transients and a loop in a long gap", () => {
  const rng = random();
  const randomHits = new Float32Array(sampleRate * 24);
  for (
    let i = 0;
    i < randomHits.length;
    i += Math.round((1.1 + rng()) * sampleRate * 0.13)
  )
    for (let j = 0; j < 800; j++)
      randomHits[i + j] = Math.sin(j * 0.03) * Math.exp(-j / 130);
  for (const audio of [
    new Float32Array(24 * sampleRate),
    Float32Array.from({ length: 24 * sampleRate }, () => rng() * 0.1),
    Float32Array.from({ length: 16 * sampleRate }, (_, i) =>
      Math.sin(i * 0.065),
    ),
    drums([120], { bars: 1 }),
    drums([120], { bars: 5, duration: 48000 }),
    randomHits,
  ])
    assert.equal(detectBeats([audio], defaultGrid), undefined);
});

test("review and recount use effective tempos, keep mark times and respect meter changes", () => {
  const grid = {
    ...defaultGrid,
    anchors: [
      { bar: 3, beat: 1, at: 4800, bpm: 116, meter: "3/4" },
      { bar: 5, beat: 1, at: 7800, bpm: 90, meter: "6/8" },
      { bar: 6, beat: 1, at: 9300 },
    ],
  };
  const before = structuredClone(grid);
  assert.deepEqual(
    tempoSections(grid).map((a) => a.bpm),
    [100, 120, 80, 80],
  );
  const double = recount(grid, 2);
  assert.deepEqual(
    tempoSections(double).map((a) => [a.bar, a.beat, a.at, a.bpm]),
    [
      [1, 1, 0, 200],
      [5, 1, 4800, 240],
      [9, 1, 7800, 160],
      [11, 1, 9300, 160],
    ],
  );
  assert.deepEqual(recount(double, 0.5), grid);
  assert.deepEqual(grid, before);
  for (const anchor of [
    { bar: 1, beat: 2, at: 500 },
    { bar: 2, beat: 1, at: 2000, bpm: 92 },
  ])
    assert.equal(
      recount({ ...defaultGrid, anchors: [anchor] }, 0.5),
      undefined,
    );
});

test("empty or oversized files and missing audio support fail before reading any bytes", async () => {
  const signal = new AbortController().signal;
  for (const [size, message] of [
    [0, /read/],
    [64 * 1024 * 1024 + 1, /64 MiB/],
    [100, /analyze audio here/],
  ]) {
    let read = false;
    const file = {
      size,
      arrayBuffer() {
        read = true;
      },
    };
    assert.match(await recordingMap(file, defaultGrid, 0, signal), message);
    assert.equal(read, false);
  }
});
