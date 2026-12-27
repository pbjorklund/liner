import test from "node:test";
import assert from "node:assert/strict";
import { dictionary } from "cmu-pronouncing-dictionary";
import { lyricLines, phrases, hitsFor } from "../src/barLyrics.ts";
import { release } from "../src/vocalTimeline.ts";
import { defaultGrid } from "../src/barGrid.ts";

function file(text, times) {
  const words = text
    .split(" ")
    .map((text, i) => ({ text, start_ms: times[i] }));
  return JSON.stringify({
    version: "1.0",
    metadata: {},
    lines: [{ text, words, start_ms: times[0] }],
  });
}
function project(source, provider, edits = {}, offset = 0, grid = defaultGrid) {
  const lines = lyricLines(source, provider, 30000);
  const rows = phrases(lines, edits, dictionary);
  const hits = hitsFor(lines, rows, true, offset, 30000, grid);
  return { lines, rows, hits };
}

test("one provider phrase crosses two displayed cues without losing its second entrance", () => {
  const times = [1000, 1300, 4260, 4410, 4890];
  const data = file("Go go go blue sky", times);
  const source = "[00:01.02]Go, go, go!\n[00:03.87]Blue sky.";
  const { hits, lines } = project(source, data);
  assert.deepEqual(
    lines.map((l) => l.at),
    [1020, 3870],
  );
  assert.deepEqual(
    hits.map((h) => h.at),
    times,
  );
  assert.ok(hits.every((h) => h.origin === "source"));
  assert.deepEqual(
    hits.map((h) => h.units[0].id),
    ["0:0", "0:4", "0:8", "1:0", "1:5"],
  );
  const edited = project(source, data, { "1:0": { at: 4500 } }, 30).hits;
  assert.equal(edited[3].at, 4530);
  assert.equal(edited[3].origin, "marked");
  assert.equal(edited[4].at, 4920);
  for (const other of [
    "[00:02.30][Instrumental]\n[00:03.87]Blue sky.",
    "[00:08.90]Blue sky.",
    "[00:03.87]Blue moon.",
  ]) {
    const result = project("[00:01.02]Go, go, go!\n" + other, data);
    assert.ok(!result.hits.some((h) => h.line > 0 && h.origin === "source"));
  }
});

test("retain unambiguous repeated entrances but never guess which final copy matched", () => {
  const data = file("glow glow bright bright", [1000, 1370, 2010, 2600]);
  const { lines, hits } = project("[00:01.37]Glow glow bright!", data);
  assert.deepEqual(
    lines[0].segments.map((s) => s.at),
    [1000, 1370],
  );
  assert.equal(hits[2].origin, "estimated");
});

test("an isolated transcription change gives a timing hint, never a source or saved hit", () => {
  const f = file("Glass birds turn back", [1000, 1280, 1990, 2130]);
  const source = "[00:01.030]Glass birds fly back";
  const { lines, hits, rows } = project(source, f);
  assert.deepEqual(
    lines[0].segments.map((s) => s.at),
    [1000, 1280, 2130],
  );
  assert.equal(rows[0].units[2].at, undefined);
  assert.equal(hits[2].origin, "estimated");
  assert.equal(hits[2].at, 1990);
  const changed = project(source, f, { "0:12": { at: 1640 } }, 75);
  assert.equal(changed.hits[2].origin, "marked");
  assert.equal(changed.hits[2].at, 1715);
  const conflict = project(source, f, { "0:16": { at: 1710 } });
  assert.ok(conflict.hits[2].at < 1710);
});

// The performance is defined before any stamps are withheld. These are
// intentionally uneven intervals, not a division of a beat into equal parts.
const accents = [0, 125, 480, 575, 1050, 1260];
const syllables = ["pa", "per ", "boats ", "on ", "blue ", "glass"];
function verse(at, keep, pattern = accents) {
  const stamp = (t) => "00:" + ((at + t) / 1000).toFixed(3).padStart(6, "0");
  return (
    "[" +
    stamp(0) +
    "]" +
    syllables
      .map(
        (s, i) => (keep.includes(i) ? "<" + stamp(pattern[i]) + ">" : "") + s,
      )
      .join("")
  );
}
const all = [0, 1, 2, 3, 4, 5];
test("recover withheld syncopated syllables from other entrances, anchored to this performance", () => {
  const complete = [verse(1000, all), verse(5000, all)];
  for (const keep of [[], [0, 2, 5], [0, 2, 3, 4, 5]]) {
    const source = [
      ...complete,
      verse(9000, keep),
      "[00:11.000][Instrumental]",
    ].join("\n");
    const { hits, rows } = project(source);
    const target = hits.filter((h) => h.line === 2);
    assert.equal(target.length, 6);
    for (const [i, h] of target.entries()) {
      assert.ok(
        Math.abs(h.at - 9000 - accents[i]) < 1,
        `syllable ${i} misplaced`,
      );
      if (i && !keep.includes(i)) {
        assert.equal(h.origin, "estimated");
        assert.equal(rows[2].units[i].at, undefined);
      }
    }
    assert.equal(release(target[0]), target[1].at);
    assert.ok(release(target.at(-1)) < 11000);
  }
});
test("word-only repeats teach word rhythm without pretending to know the internal syllables", () => {
  const kept = [0, 2, 3, 4, 5];
  const source = [verse(1000, kept), verse(5000, kept), verse(9000, [])].join(
    "\n",
  );
  const { hits, lines, rows } = project(source);
  const target = hits.filter((h) => h.line === 2);
  assert.deepEqual(
    kept.map((i) => target[i].at),
    kept.map((i) => 9000 + accents[i]),
  );
  assert.ok(target[1].at > target[0].at && target[1].at < target[2].at);
  assert.equal(target[0].origin, "line");
  assert.ok(target.slice(1).every((h) => h.origin === "estimated"));
  assert.ok(rows[2].units.every((u) => u.at === undefined));
  assert.deepEqual(lines[2].segments, []);
  const bare = project(verse(9000, [])).hits;
  const once = project(
    [verse(1000, kept), verse(9000, [])].join("\n"),
  ).hits.filter((h) => h.line === 1);
  assert.deepEqual(
    once.map((h) => h.at),
    bare.map((h) => h.at),
  );
});
test("a quick run keeps its local pace before a long rest without dragging the next slow verse with it", () => {
  const source = [
    "[00:00]<00:00>red <00:00.125>blue <00:00.250>green <00:00.375>white <00:00.500>black gold grey",
    "[00:04][Instrumental]",
    "[00:08]<00:08>high <00:08.400>low <00:08.800>near <00:09.200>far <00:09.600>right left down",
    "[00:14][Instrumental]",
  ].join("\n");
  const { hits } = project(source);
  const estimates = hits.filter((h) => h.origin === "estimated");
  const expected = [625, 750, 10000, 10400];
  assert.equal(estimates.length, expected.length);
  estimates.forEach((h, i) =>
    assert.ok(
      Math.abs(h.at - expected[i]) < 10,
      `expected ${expected[i]}, got ${h.at}`,
    ),
  );
});
test("repeated internal cuts can be learned across different lines without retiming the word", () => {
  const source = [
    "[00:00]<00:00>pa<00:00.110>per <00:00.440>glass",
    "[00:02]<00:02>red <00:02.500>pa<00:02.620>per <00:02.980>birds",
    "[00:04]<00:04>two <00:04.500>paper <00:05>boats",
    "[00:08]<00:08>paper <00:11>kite",
  ].join("\n");
  const { hits, lines } = project(source);
  const learned = hits.filter((h) => h.line === 2);
  assert.deepEqual(
    learned.map((h) => h.at),
    [4000, 4500, 4625, 5000],
  );
  assert.equal(learned[2].origin, "estimated");
  assert.equal(learned[2].units[0].at, undefined);
  assert.equal(lines[2].segments.length, 3);
  assert.ok(hits.filter((h) => h.line === 3)[1].at < 8500);
  const marked = project(source, undefined, {
    "2:6": { at: 4690 },
  }).hits.filter((h) => h.line === 2);
  assert.equal(marked[2].at, 4690);
  assert.equal(marked[2].origin, "marked");
});
test("a repeated phrase follows its new anchors and ignores contradictory examples", () => {
  const source = [
    verse(1000, all),
    verse(5000, all),
    verse(9000, [0, 2, 5], [0, 0, 600, 0, 0, 1575]),
  ].join("\n");
  const { hits } = project(source, undefined, {}, 50);
  const target = hits.filter((h) => h.line === 2);
  assert.deepEqual(
    target.map((h) => h.at),
    accents.map((t) => 9050 + t * 1.25),
  );
  const conflict = [
    verse(1000, all),
    verse(5000, all, [0, 395, 480, 945, 1100, 1260]),
    verse(9000, [0, 2, 5]),
  ].join("\n");
  const varied = project(conflict).hits.filter((h) => h.line === 2);
  const alone = project(verse(9000, [0, 2, 5])).hits;
  assert.equal(varied[1].at, alone[1].at);
  assert.equal(varied[3].at, alone[3].at);
});
