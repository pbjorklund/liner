import test from "node:test";
import assert from "node:assert/strict";
import { dictionary } from "cmu-pronouncing-dictionary";
import { lyricLines, phrases, hitsFor } from "../src/barLyrics.ts";
import { defaultGrid } from "../src/barGrid.ts";
import { syllables } from "../src/syllables.ts";
import { paginate } from "../src/barRows.ts";
import { rhymes } from "../src/barRhymes.ts";

function render(source, edits = {}, options = {}) {
  const {
    grid = defaultGrid,
    duration = 12000,
    file,
    offset = 0,
    detail = true,
  } = options;
  const lines = lyricLines(source, file, duration);
  const parts = phrases(lines, edits, dictionary);
  const hits = hitsFor(lines, parts, detail, offset, duration, grid);
  const page = paginate(grid, hits, duration, 0, 960, (s) => s.length * 9, 20);
  return {
    hits,
    parts,
    page,
    bars: page.rows.map((r) =>
      r.hits.flatMap((h) => h.units.map((u) => u.text.trim())),
    ),
  };
}

test("a downbeat cuts a word even when the file only knows the line start", () => {
  for (const input of [
    "[00:01.860]paper boat",
    "[00:01.860]<00:01.860>paper <00:02.360>boat",
  ]) {
    const { hits, bars, page } = render(input);
    assert.deepEqual(bars.slice(0, 2), [["pa"], ["per", "boat"]]);
    assert.equal(hits[0].at, 1860);
    assert.equal(hits[1].origin, "estimated");
    assert.equal(hits[1].units[0].at, undefined);
    assert.equal(page.rows[0].cells[3].hits[0].units[0].text, "pa");
    assert.ok(hits[1].at >= 2000 && hits[1].at < hits[2].at);
    assert.equal(
      hits.flatMap((h) => h.units.map((u) => u.text)).join(""),
      "paper boat",
    );
  }
});

test("explicit segments, word ends and manual changes constrain only the missing starts", () => {
  const source =
    "[offset:+50]\n[00:01.810]<00:01.810>pa<00:01.930>per <00:02.450>boat<00:06.950>";
  const { hits, bars, page } = render(source, {}, { offset: 100 });
  assert.deepEqual(
    hits.map((h) => h.at),
    [1860, 1980, 2500],
  );
  assert.deepEqual(bars[0], ["pa", "per"]);
  assert.equal(hits[2].end, 7000);
  assert.equal(page.rows[3].sustain.until, 7000);
  assert.equal(page.rows[4].sustain, undefined);
  const changed = render(source, { "0:2": { at: 1970 } }, { offset: 100 });
  assert.deepEqual(
    changed.hits.map((h) => h.at),
    [1860, 2070, 2500],
  );
  assert.equal(changed.hits[1].origin, "marked");
  const file =
    "version: '1.0'\nmetadata: {}\nlines:\n- start_ms: 1860\n  text: paper boat\n  words:\n  - {text: 'paper ', start_ms: 1860, end_ms: 2400}\n  - {text: boat, start_ms: 3100, end_ms: 4100}";
  const fine = render("[00:01.860]paper boat", {}, { file }).hits;
  assert.equal(fine[0].end, undefined);
  assert.equal(fine[1].end, 2400);
  assert.ok(fine[1].at > 2000 && fine[1].at < 2400);
  assert.equal(fine[2].at, 3100);
  assert.equal(fine[2].end, 4100);
});

test("syllable breaks respect spelling, manual joins, source ranges and the stressed rhyme", () => {
  const { parts } = render("[00:00]paper pillow boat tonight\n[00:03]bright");
  assert.deepEqual(
    parts[0].units.map((u) => u.word),
    ["pa", "per", "pil", "low", "boat", "to", "night"],
  );
  const map = rhymes(parts, dictionary, "both");
  assert.deepEqual(
    map.families.get(parts[0].units[6].id),
    map.families.get(parts[1].units[0].id),
  );
  assert.ok(map.families.has(parts[0].units[6].id));
  assert.equal(map.families.has(parts[0].units[5].id), false);
  assert.deepEqual(render("[00:00]paper", { "0:2": { join: true } }).bars[0], [
    "paper",
  ]);
  assert.deepEqual(render("[00:00]paper", { "0:3": { split: true } }).bars[0], [
    "pap",
    "er",
  ]);
  const original = "A café, e\u0301lan 東京 — isn't it?";
  const out = render("[00:00]" + original).parts[0].units;
  assert.equal(out.map((u) => u.text).join(""), original);
  assert.ok(out.every((u) => !/^\p{M}/u.test(u.text)));
});

test("one supplied split leaves the other syllables intact, and a known word span never becomes an empty bar", () => {
  const partial = render("[00:00]<00:00>over<00:01.260>drive");
  assert.deepEqual(
    partial.hits.map((h) => h.units[0].word),
    ["o", "ver", "drive"],
  );
  assert.equal(partial.hits[1].origin, "estimated");
  assert.equal(partial.hits[2].at, 1260);
  const { hits, page } = render("[00:01.860]<00:01.860>paper<00:07>");
  assert.equal(hits[0].handoff, hits[1].at);
  assert.equal(hits[0].end, undefined);
  assert.equal(hits[1].end, 7000);
  assert.ok(page.rows[1].sustain);
  assert.deepEqual(page.rows[1].shading, [{ left: 0, right: 1 }]);
  assert.equal(page.rows[4].sustain, undefined);
});

test("estimated starts cross a fitted meter change without moving either supplied voice", () => {
  const grid = {
    ...defaultGrid,
    anchors: [{ bar: 2, beat: 1, at: 2100, meter: "3/4", bpm: 100 }],
  };
  const { hits, page } = render(
    "[00:02.000]paper boat\n[00:02.000]blue sky\n[00:03.900]last",
    {},
    { grid },
  );
  assert.deepEqual(
    hits.filter((h) => h.origin !== "estimated").map((h) => h.at),
    [2000, 2000, 3900],
  );
  assert.deepEqual(
    page.rows[0].hits.map((h) => h.lane),
    [0, 1],
  );
  assert.equal(page.rows[1].cells.length, 3);
  assert.ok(page.rows[1].hits.some((h) => h.units[0].word === "per"));
  assert.equal(page.rows[2].hits[0].units[0].word, "last");
});

test("stress, consonant endings and vowel clusters map back to original character ranges", () => {
  for (const [word, pieces, stress] of [
    ["something", ["some", "thing"], [1, 0]],
    ["rhythm", ["rhyth", "m"], [1, 0]],
    ["quiet", ["qui", "et"], [1, 0]],
    ["yellow", ["yel", "low"], [1, 0]],
    ["boxes", ["box", "es"], [1, 0]],
    ["bottle", ["bot", "tle"], [1, 0]],
    ["radio", ["ra", "di", "o"], [1, 0, 2]],
    ["morning", ["morn", "ing"], [1, 0]],
    ["special", ["spe", "cial"], [1, 0]],
    ["vision", ["vi", "sion"], [1, 0]],
    ["initial", ["i", "ni", "tial"], [2, 1, 0]],
  ]) {
    const parts = syllables(word, dictionary);
    assert.deepEqual(
      parts.map(({ start }, i) => word.slice(start, parts[i + 1]?.start)),
      pieces,
    );
    assert.deepEqual(
      parts.map((p) => p.stress),
      stress,
    );
  }
  assert.deepEqual(syllables("read", dictionary, "R IY1 D"), [
    { start: 0, stress: 1 },
  ]);
  for (const text of [
    "a".repeat(97),
    "ae-io",
    "rthm",
    "yaaaay",
    "東京",
    "e\u0301lan",
  ])
    assert.equal(syllables(text, {}).length, 1);
});

test("sub-beat spacing follows the performed starts, not the widths of earlier syllables", () => {
  const x = (t) =>
    render(`[00:00]<00:00>go <00:00.${t}>by`).page.rows[0].hits[1].x;
  assert.ok(x(375) - x(125) > 90);
  const { bars, hits } = render("[00:00]A small boat\n[00:08]A wave");
  assert.deepEqual(bars.slice(1, 4), [[], [], []]);
  assert.equal(hits[3].at, 8000);
  assert.equal(render("A small boat").hits.length, 0);
});
