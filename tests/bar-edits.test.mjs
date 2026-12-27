import test from "node:test";
import assert from "node:assert/strict";
import { dictionary } from "cmu-pronouncing-dictionary";
import { lyricLines, phrases, hitsFor } from "../src/barLyrics.ts";
import { hitWindow, editHit } from "../src/barEdits.ts";
import { barClock } from "../src/useAndroidPlayback.ts";

function reader(text, edits = {}, duration = 9000) {
  const lines = lyricLines(text, undefined, duration);
  const parts = phrases(lines, edits, dictionary);
  const units = parts[0].units;
  return {
    units,
    hits: hitsFor(lines, parts, true, 0, duration),
    edit: (i, patch, id = units[i].id) =>
      editHit(edits, units, i, id, patch, lines[0]),
    window: (i, offset = 0) =>
      hitWindow(units, units[i], lines[0], { duration, offset }),
  };
}

test("joining the only mark in plain text keeps a playable word instead of an empty grid", () => {
  const text = "blue birds";
  const edits = { "0:5": { at: 5400, end: 6200 } };
  const before = reader(text, edits);
  const joined = before.edit(1, { join: true, split: false });
  const { hits } = reader(text, joined);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].units[0].word, text);
  assert.equal(hits[0].origin, "marked");
  assert.equal(hits[0].at, 5400);
  assert.equal(hits[0].end, 6200);
  assert.deepEqual(edits, { "0:5": { at: 5400, end: 6200 } });
  const separated = reader(text, joined).edit(
    0,
    { split: true, join: false },
    "0:5",
  );
  const back = reader(text, separated);
  assert.equal(back.hits.length, 2);
  assert.ok(back.hits[1].at > back.hits[0].at);
  assert.equal(back.hits[1].end, 6200);
});

test("joining a later mark respects an existing line onset and any preceding anchors", () => {
  const changes = { "0:5": { at: 5400, end: 6200 } };
  const line = "[00:04]blue birds";
  const joined = reader(line, changes).edit(1, { join: true });
  const [word] = reader(line, joined).hits;
  assert.equal(word.at, 4000);
  assert.equal(word.origin, "line");
  assert.equal(word.end, 6200);
  for (const first of [{ at: 4260 }, { at: 4260, end: 4900 }]) {
    const edits = { ...changes, "0:0": first };
    const after = reader(line, edits).edit(1, { join: true });
    assert.deepEqual(after["0:0"], { at: 4260, end: 6200 });
    assert.deepEqual(edits["0:0"], first);
  }
  const source = "[00:01]<00:01>pa<00:01.500>per<00:03>";
  const result = reader(source).edit(1, { join: true });
  assert.equal(reader(source, result).hits[0].end, 3000);
  assert.deepEqual(Object.keys(result), ["0:2"]);
});

test("split and join keep marked ends separate from estimates and never change undo history", () => {
  const text = "[00:01]<00:01>blue<00:04>";
  const original = { "0:0": { at: 1100, end: 3760, family: "@a" } };
  const split = reader(text, original).edit(0, { split: true }, "0:2");
  const { hits } = reader(text, split);
  assert.deepEqual(
    hits.map((h) => h.origin),
    ["marked", "estimated"],
  );
  assert.equal(hits[0].end, undefined);
  assert.equal(hits[1].end, 3760);
  assert.equal(split["0:2"].at, undefined);
  const rejoined = reader(text, split).edit(1, { join: true, split: false });
  assert.deepEqual(rejoined["0:0"], original["0:0"]);
  assert.equal(reader(text, rejoined).hits[0].end, 3760);
  assert.equal(original["0:0"].end, 3760);
  assert.equal(split["0:0"].end, undefined);
  const link = reader(text, original).edit(0, { family: "@b" });
  assert.deepEqual(link["0:0"], { at: 1100, end: 3760, family: "@b" });
});

test("marks use the listener offset once and reserve space for intervening syllables", () => {
  const source = "[00:00]red blue <00:03>sky\n[00:00]echo";
  const { window } = reader(source, { "0:0": { at: 500, end: 1950 } });
  for (const offset of [300, 0, -300]) {
    const first = window(0, offset),
      last = window(2, offset);
    assert.equal(first.allows(-offset), true);
    assert.equal(first.allows(-offset - 1), false);
    assert.equal(first.limit, 2999);
    assert.equal(first.allows(3000), false);
    assert.equal(last.allows(1950), false);
    assert.equal(last.allows(1951), true);
    assert.equal(last.allows(9000 - offset), false);
    assert.equal(last.limit, 9000 - offset);
  }
  const untimed = reader("red blue", {}, 0).window(1);
  assert.equal(untimed.allows(0), true);
  assert.equal(untimed.allows(5400000), true);
  for (const n of [NaN, Infinity, -Infinity, 1.5, 2 ** 53])
    assert.equal(untimed.allows(n), false);
  const inner = reader("[00:00]red <00:01>blue").window(0);
  assert.equal(inner.limit, 1000);
});

test("an edited start cannot precede a marked release, but may follow it immediately", () => {
  const { window } = reader("[00:00]red blue <00:03>sky", {
    "0:0": { at: 500, end: 1950 },
  });
  assert.equal(window(1).allows(1949), false);
  assert.equal(window(1).allows(1950), true);
  const overlap = reader("[00:00]red <00:02.500>blue\n[00:00]gold", {
    "0:0": { at: 500, end: 1950 },
  });
  assert.equal(overlap.window(1).allows(1949), false);
  assert.equal(overlap.window(1).allows(1950), true);
});

test("the Android bar clock stops advancing when playback loses its position or goes into the background", () => {
  const track = {
    playing: true,
    position: 2500,
    sampled: 1000,
    speed: 1.5,
    duration: 8000,
    bpm: 96,
  };
  for (const clock of [
    barClock(false, track),
    barClock(true, { ...track, positionKnown: false }),
    barClock(true, undefined, 8000),
  ]) {
    assert.equal(clock.playing, false);
    assert.equal(clock.read(1300), undefined);
    assert.equal(clock.duration, 8000);
  }
  const known = barClock(true, track);
  assert.equal(known.bpm, 96);
  assert.equal(known.read(1200), 2800);
  assert.equal(known.read(12000), 4375);
  assert.equal(barClock(true, { ...track, playing: false }).read(9000), 2500);
});
