import test from "node:test";
import assert from "node:assert/strict";
import { reading } from "../src/timing.ts";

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
