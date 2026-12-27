import test from "node:test";
import assert from "node:assert/strict";
import { passages, reading } from "../src/timing.ts";
import { lyricLines } from "../src/barLyrics.ts";

test("simultaneous Bars voices share reader rows, note numbers and non-overlapping lanes", () => {
  const text =
    "[00:01]<00:01>Rain\n[00:01]Clouds\n[00:02]drift\n[00:03]Past\n[00:04]Rain\n[00:04]Clouds\n[00:05]drift";
  const pair = { id: 1, fragment: "Clouds drift" },
    single = { id: 2, fragment: "Rain" },
    bridge = { id: 3, fragment: "drift Past Rain" };
  const model = reading(text, [pair, single, bridge]);
  const voices = lyricLines(text, undefined, 6000);
  assert.deepEqual(
    voices.map((v) => v.line),
    [0, 0, 1, 2, 3, 3, 4],
  );
  assert.deepEqual(
    [...model.numbers],
    [
      [1, 1],
      [2, 2],
      [3, 3],
    ],
  );
  assert.deepEqual(passages(model.aligned), [
    { note: pair, start: 0, end: 1, lane: 0 },
    { note: single, start: 0, end: 0, lane: 1 },
    { note: bridge, start: 1, end: 3, lane: 1 },
    { note: pair, start: 3, end: 4, lane: 0 },
    { note: single, start: 3, end: 3, lane: 2 },
  ]);
});

test("only matching annotations receive numbers, in first passage order", () => {
  const notes = [
    { id: 1, fragment: "West gate" },
    { id: 2, fragment: "Platform five" },
    { id: 3, fragment: "Ticket booth" },
  ];
  const lrc =
    "[00:01]Platform\n[00:02]five\n[00:03]West gate\n[00:04]Platform five";
  const model = reading(lrc, [...notes, notes[1]]);
  assert.deepEqual(
    model.ordered.map((n) => n.id),
    [2, 1],
  );
  assert.deepEqual(
    [...model.numbers],
    [
      [2, 1],
      [1, 2],
    ],
  );
  assert.deepEqual(
    model.aligned.map((row) => row.map((n) => n.id)),
    [[2], [2], [1], [2]],
  );
  assert.deepEqual(reading("Unrelated file", notes).ordered, []);
  assert.deepEqual(reading("West gate", notes).ordered, [notes[0]]);
  assert.deepEqual(reading("", notes).ordered, notes);
});
