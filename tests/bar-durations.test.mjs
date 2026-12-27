import test from "node:test";
import assert from "node:assert/strict";
import { dictionary } from "cmu-pronouncing-dictionary";
import { lyricLines, phrases, hitsFor } from "../src/barLyrics.ts";
import { release } from "../src/vocalTimeline.ts";
import { defaultGrid } from "../src/barGrid.ts";
import { paginate } from "../src/barRows.ts";

function project(
  source,
  {
    file,
    changes = {},
    duration = 12000,
    detail = true,
    offset = 0,
    grid = defaultGrid,
  } = {},
) {
  const lines = lyricLines(source, file, duration);
  const parts = phrases(lines, changes, dictionary);
  const hits = hitsFor(lines, parts, detail, offset, duration, grid);
  return { lines, parts, hits };
}
function timed(lines) {
  return JSON.stringify({ version: "1.0", metadata: {}, lines });
}
const birds = timed([
  {
    text: "Glass birds",
    start_ms: 1000,
    end_ms: 5800,
    words: [
      { text: "Glass ", start_ms: 1000 },
      { text: "birds", start_ms: 1400, end_ms: 5800 },
    ],
  },
]);

test("a closing inline timestamp without a duplicate opening stamp is still an explicit release", () => {
  for (const [text, syllables] of [
    ["blue", 1],
    ["paper", 2],
  ]) {
    const { hits, lines } = project("[00:01]" + text + " <00:05.250>");
    assert.equal(lines[0].text, text);
    assert.equal(hits.length, syllables);
    assert.equal(hits[0].at, 1000);
    assert.equal(hits.at(-1).end, 5250);
    if (syllables === 2) assert.equal(release(hits[0]), hits[1].at);
  }
  assert.equal(project("[00:01]blue<00:00.50>").hits[0].end, undefined);
});

test("the source offset applies once to all provider boundaries, separately from the listener offset", () => {
  for (const shift of [200, 900, -1250]) {
    const source = `[offset:${shift}]\n[00:01]Glass birds`;
    const { lines, hits } = project(source, { file: birds, offset: 70 });
    assert.equal(lines[0].at, 1000 - shift);
    assert.equal(lines[0].until, 5800 - shift);
    assert.deepEqual(
      lines[0].segments.map((p) => p.at),
      [1000 - shift, 1400 - shift],
    );
    assert.deepEqual(
      hits.map((h) => h.at),
      [1070 - shift, 1470 - shift],
    );
    assert.equal(hits[1].end, 5870 - shift);
  }
});

test("offsets that put a sustained onset before zero retain the audible tail without rewriting the stamp", () => {
  for (const detail of [true, false]) {
    const { hits, lines } = project(
      "[00:00.10]<00:00.10>blue<00:03.200>\n[00:04]sky",
      { offset: -500, detail },
    );
    assert.equal(lines[0].segments[0].at, 100);
    assert.deepEqual(
      hits.map((h) => h.at),
      [0, 3500],
    );
    assert.equal(release(hits[0]), 2700);
    const page = paginate(defaultGrid, hits, 12000, 0, 360, () => 35, 16);
    assert.equal(page.rows[1].sustain.until, 2700);
    assert.equal(page.rows[1].hits.length, 1);
    assert.equal(page.rows[2].sustain, undefined);
    assert.equal(
      project("[00:00]<00:00>past<00:00.5>", { offset: -500, detail }).hits
        .length,
      0,
    );
  }
});

test("joining explicitly timed syllables keeps the full supplied end, even after another split", () => {
  const source = "[00:01]<00:01>pa<00:02.500>per<00:05>";
  for (const detail of [true, false]) {
    const { hits } = project(source, {
      detail,
      changes: { "0:2": { join: true } },
    });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].units[0].word, "paper");
    assert.equal(hits[0].end, 5000);
  }
  const { hits } = project(source, {
    changes: { "0:2": { join: true }, "0:3": { split: true } },
  });
  assert.equal(hits[0].end, undefined);
  assert.equal(hits[1].end, 5000);
  assert.equal(hits[1].origin, "estimated");
});

test("word mode cannot expire before its last sung syllable", () => {
  const source = "[00:01]<00:01>pa<00:01.40>per <00:01.80>boat";
  const changes = { "0:0": { at: 1000, end: 1200 } };
  const syllables = project(source, { changes }).hits;
  assert.equal(release(syllables[0]), 1200);
  assert.equal(release(syllables[1]), 1800);
  const { hits } = project(source, { changes, detail: false });
  assert.equal(release(hits[0]), 1800);
  assert.equal(hits[0].end, undefined);
});

test("a stale correction cannot make an earlier release end a newly retimed word before it starts", () => {
  const { hits } = project("[00:01]<00:01>paper<00:05>", {
    changes: { "0:0": { at: 5400 } },
  });
  assert.equal(hits[0].at, 5400);
  assert.ok(hits[1].at > 5400);
  assert.ok(hits.every((h) => release(h) > h.at));
});

test("explicit word ends and release after a marked syllable preserve the gap and stop at track end", () => {
  const { hits } = project("[00:01]Glass birds", {
    file: birds,
    changes: { "0:0": { at: 1000, end: 1130 } },
    offset: 600,
    duration: 6000,
  });
  assert.deepEqual(hits.map(release), [1730, 6000]);
  const other = project("[00:01]red blue gold", {
    changes: { "0:0": { at: 1000, end: 1180 }, "0:9": { at: 1400 } },
  }).hits;
  assert.equal(other[1].at, 1180);
  assert.equal(other[1].origin, "estimated");
  assert.equal(other[2].at, 1400);
});

test("a release after the recording cannot erase the supplied onsets", () => {
  const inline = "[00:01]<00:01>Glass <00:01.400>birds<00:05.800>";
  for (const [text, file] of [
    [inline, undefined],
    ["[00:01]Glass birds", birds],
  ]) {
    const { hits, lines } = project(text, { file, duration: 5750 });
    assert.deepEqual(
      hits.map((h) => h.at),
      [1000, 1400],
    );
    assert.equal(lines[0].segments.at(-1).end, 5800);
    assert.equal(hits[1].end, 5750);
    assert.ok(hits.every((h) => h.origin === "source"));
  }
});

test("a closing tag bounds provider matches even when the opening stamp is implicit", () => {
  for (const opening of ["", "<00:01>"]) {
    const { hits } = project("[00:01]" + opening + "Glass birds<00:01.350>", {
      file: birds,
    });
    assert.equal(hits.length, 2);
    assert.equal(hits[0].at, 1000);
    assert.equal(hits[1].origin, "estimated");
    assert.ok(hits[1].at > 1000 && hits[1].at < 1350);
    assert.equal(release(hits[1]), 1350);
  }
});

test("invalid section settings in a draft don't hide existing marks", () => {
  const grid = { ...defaultGrid, anchors: [{ bar: 4, beat: 1, at: 0 }] };
  const { hits } = project("[00:01]paper", {
    changes: { "0:2": { at: 1350 } },
    grid,
  });
  assert.deepEqual(
    hits.map((h) => h.at),
    [1000, 1350],
  );
});

test("the recording boundary clips a provider's single-word hold but not its stamp", () => {
  const file = timed([{ text: "Glow", start_ms: 1010, end_ms: 3100 }]);
  const { hits, lines } = project("[00:01]Glow", { file, duration: 3000 });
  assert.equal(lines[0].segments[0]?.end, 3100);
  assert.equal(hits[0].at, 1010);
  assert.equal(hits[0].end, 3000);
});

test("a marked break stops provider holds without truncating local holds or a concurrent voice", () => {
  const source = "[00:01]Glass birds\n[00:02][Instrumental]\n[00:06]sky";
  const { hits, lines } = project(source, { file: birds });
  assert.equal(release(hits[1]), 2000);
  assert.equal(lines[0].until, 2000);
  const local = project(
    source.replace("Glass birds", "<00:01>Glass <00:01.40>birds<00:03.8>"),
    { file: birds },
  );
  assert.equal(release(local.hits[1]), 3800);
  const voice = project(source.replace("[Instrumental]", "wind"), {
    file: birds,
  });
  assert.equal(release(voice.hits[1]), 5800);
  const marked = project(source, {
    file: birds,
    changes: { "0:6": { at: 1460, end: 3920 } },
  });
  assert.equal(release(marked.hits[1]), 3920);
});

test("a first word's provider release stays on that word after discarding a late neighbor", () => {
  const file = timed([
    {
      text: "Glass birds",
      start_ms: 1000,
      words: [
        { text: "Glass ", start_ms: 1000, end_ms: 1540 },
        { text: "birds", start_ms: 2490 },
      ],
    },
  ]);
  const { hits } = project("[00:01]Glass birds\n[00:02][Instrumental]", {
    file,
  });
  assert.equal(hits[0].end, 1540);
  assert.equal(hits[1].at, 1540);
  assert.equal(hits[1].origin, "estimated");
  assert.equal(hits[1].end, undefined);
});

test("a trailing inline start beyond the reported duration is not retimed as an early estimate", () => {
  const source =
    "[00:01]<00:01.090>Glass <00:01.440>birds <00:02.040>rise<00:02.200>";
  const { hits, lines } = project(source, { duration: 2000 });
  assert.deepEqual(
    hits.map((h) => h.at),
    [1090, 1440],
  );
  assert.deepEqual(
    lines[0].segments.map((s) => s.at),
    [1090, 1440, 2040],
  );
  const shifted = project(source, { duration: 2000, offset: -100 });
  assert.deepEqual(
    shifted.hits.map((h) => h.at),
    [990, 1340, 1940],
  );
  assert.equal(shifted.hits.at(-1).end, 2000);
});

test("a provider tail just beyond a rounded duration cannot erase preceding stamps", () => {
  const file = timed([
    {
      text: "Glass birds rise",
      start_ms: 1000,
      end_ms: 2200,
      words: [
        { text: "Glass ", start_ms: 1090 },
        { text: "birds ", start_ms: 1440 },
        { text: "rise", start_ms: 2040, end_ms: 2200 },
      ],
    },
  ]);
  for (const offset of [0, -100]) {
    const { hits, lines } = project("[00:01]Glass birds rise", {
      file,
      duration: 2000,
      offset,
    });
    assert.deepEqual(
      lines[0].segments.map((s) => s.at),
      [1090, 1440, 2040],
    );
    assert.deepEqual(
      hits.map((h) => h.at),
      offset ? [990, 1340, 1940] : [1090, 1440],
    );
    assert.ok(hits.every((h) => h.origin === "source"));
    assert.ok(hits.every((h) => release(h) <= 2000));
  }
});

test("malformed or implausible provider lines fall back to the displayed lyrics", () => {
  const valid = {
    text: "Glass birds",
    start_ms: 1000,
    words: [
      { text: "Glass ", start_ms: 1000 },
      { text: "birds", start_ms: 1300 },
    ],
  };
  for (const bad of [
    { ...valid, text: "" },
    { ...valid, start_ms: 15000 },
    { ...valid, words: {} },
    { ...valid, words: [valid.words[0]] },
    { ...valid, words: [null] },
    { ...valid, words: [{ text: "", start_ms: 1000 }] },
    {
      ...valid,
      words: [valid.words[0], { text: "birds", start_ms: 10000000 }],
    },
  ]) {
    const { lines, hits } = project("[00:01]Glass birds", {
      file: timed([bad]),
    });
    assert.equal(lines[0].text, "Glass birds");
    assert.deepEqual(lines[0].segments, []);
    assert.deepEqual(
      hits.map((h) => h.origin),
      ["line", "estimated"],
    );
  }
});

test("overlapping voices keep independent holds and never duplicate their text", () => {
  const file = timed([
    { text: "Blue", start_ms: 1000, end_ms: 4800 },
    { text: "Gold", start_ms: 1000, end_ms: 7000 },
  ]);
  const { hits } = project("[00:01]Blue\n[00:01]Gold", { file });
  assert.deepEqual(hits.map(release), [4800, 7000]);
  const page = paginate(defaultGrid, hits, 8000, 0, 320, () => 35, 14);
  assert.deepEqual(
    page.rows.map((r) => r.hits.length),
    [2, 0, 0, 0],
  );
  assert.deepEqual(page.rows.at(-1).shading, [{ left: 0, right: 0.5 }]);
});
