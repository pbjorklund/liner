import { test } from "node:test";
import assert from "node:assert/strict";
import { dictionary } from "cmu-pronouncing-dictionary";
import { lyricLines, phrases, hitsFor } from "../src/barLyrics.ts";
import { release } from "../src/vocalTimeline.ts";
import { paginate } from "../src/barRows.ts";
import { defaultGrid } from "../src/barGrid.ts";

function row(text, times) {
  const terms = text.split(" ");
  return {
    text,
    start_ms: times[0],
    words: terms.map((word, i) => ({
      text: word + (i + 1 === terms.length ? "" : " "),
      start_ms: times[i],
    })),
  };
}
function read(lrc, ...lines) {
  const file = JSON.stringify({ version: "1.0", metadata: {}, lines });
  return lyricLines(lrc, file, 12000);
}
const times = (line) => line.segments.map((s) => s.at);
const stamps = [1000, 1190, 1510, 1680];
const glass = row("Glass birds turn back", stamps);

test("a timestamp discrepancy or punctuation cannot change the performed rhythm", () => {
  for (const [timestamp, text] of [
    ["01.010", glass.text],
    ["01.000", "Glass birds, turn back"],
    ["01.360", "“GLASS”  birds... turn back!"],
  ]) {
    const lines = read(
      "[00:" + timestamp + "]" + text + "\n[00:03]Next",
      glass,
    );
    assert.deepEqual(times(lines[0]), stamps);
    assert.equal(lines[0].at, Math.round(Number(timestamp) * 1000));
    const parts = phrases(lines, {}, dictionary);
    assert.equal(parts[0].units.map((u) => u.text).join(""), text);
    assert.deepEqual(
      parts[0].units.map((u) => u.at),
      stamps,
    );
    const hits = hitsFor(lines, parts, true, 0, 12000).slice(0, 4);
    assert.ok(hits.every((h) => h.origin === "source"));
    assert.deepEqual(
      hits.map((h) => h.at),
      stamps,
    );
    assert.deepEqual(hits.slice(0, 3).map(release), stamps.slice(1));
  }
});

test("word starts refer to original graphemes, even with curly quotes, compounds or a revised word", () => {
  const text = "(Cafe\u0301) can’t turn back";
  const lines = read("[00:01.040]" + text, row("Café can't turn back", stamps));
  assert.deepEqual(
    lines[0].segments.map((p) => p.from),
    [0, 8, 14, 19],
  );
  const changed = phrases(lines, { "0:14": { at: 1450 } }, null);
  assert.deepEqual(
    changed[0].units.map((u) => u.at),
    [1000, 1190, 1450, 1680],
  );
  const split = read(
    "[00:01.080]Red moon light goes out",
    row("red moonlight goes out", stamps),
  );
  assert.deepEqual(
    phrases(split, {}, null)[0].units.map((u) => u.at),
    [1000, 1190, undefined, 1510, 1680],
  );
  const revised = read("[00:01.030]Glass birds fly back", glass);
  const hits = hitsFor(revised, phrases(revised, {}, null), true, 0, 12000);
  assert.deepEqual(
    hits.map((h) => h.origin),
    ["source", "source", "estimated", "source"],
  );
  assert.ok(hits[2].at > 1190 && hits[2].at < 1680);
});

test("opening punctuation follows its word across a beat and keeps the original edit key", () => {
  const text = "Glass (birds) turn back!";
  const wrapped = row(text, stamps);
  for (const lines of [
    read("[00:01.200]" + text, glass),
    read("[00:01.100]Glass birds turn back!", wrapped),
    read("[00:01.010]" + text, wrapped),
    read("[00:01]<00:01>Glass <00:01.190>(birds) turn back!", glass),
  ]) {
    const units = phrases(lines, {}, null)[0].units;
    assert.deepEqual(
      units.map((u) => u.at),
      stamps,
    );
    assert.equal(units[0].word, "Glass");
    const letter = lines[0].text.indexOf("birds");
    assert.equal(units[1].word, letter === 7 ? "(birds)" : "birds");
    assert.equal(units[1].id, "0:" + letter);
    assert.equal(units.map((u) => u.text).join(""), lines[0].text);
    assert.equal(
      phrases(lines, { ["0:" + letter]: { at: 1234 } }, null)[0].units[1].at,
      1234,
    );
  }
});
test("preserve source cuts inside a word when spelling and separators change", () => {
  const timed = row("moon light fades", [1000, 1234, 1550]);
  const [joined] = read("[00:01.020]Moonlight fades!", timed);
  assert.deepEqual(
    joined.segments.map((s) => s.from),
    [0, 4, 10],
  );
  timed.text = "moonlight fades";
  timed.words[0].text = "moon";
  const [split] = read("[00:01.050]MOONLIGHT, fades!", timed);
  assert.deepEqual(
    split.segments.map((s) => s.from),
    [0, 4, 11],
  );
  assert.deepEqual(times(split), [1000, 1234, 1550]);
  const short = row("Blue sky", [1000, 1540]);
  short.words[0].text = "Blue";
  assert.deepEqual(times(read("[00:01.050]Blue sky", short)[0]), [1000, 1540]);
});
test("joining provider words uses the displayed character boundary, not the normalized length", () => {
  for (const [first, display] of [
    ["can't", "Can’t"],
    ["Café", "Cafe\u0301"],
    ["Cafe\u0301", "Café"],
    ["L'été", "L’e\u0301te\u0301"],
  ]) {
    const text = display + "light fades";
    const lines = read(
      "[00:01]" + text,
      row(first + " light fades", stamps.slice(0, 3)),
    );
    const units = phrases(lines, {}, null)[0].units;
    assert.deepEqual(
      units.map((u) => u.word),
      [display, "light", "fades"],
    );
    assert.deepEqual(
      units.map((u) => u.at),
      stamps.slice(0, 3),
    );
    assert.equal(units[1].id, "0:" + display.length);
    assert.equal(units.map((u) => u.text).join(""), text);
  }
});

test("inconsistent word data cannot spill into a different verse or across an instrumental marker", () => {
  const mismatched = row("red birds", [1000, 10100]);
  const [a] = read(
    "[00:01.05]Red birds!\n[00:02.5][Instrumental]\n[00:05]Abrupt",
    mismatched,
  );
  assert.ok(a.segments.every((s) => s.at < 2500));
  const [b] = read("[00:01]Go", {
    text: "go",
    start_ms: 1000,
    words: [{ text: "go", start_ms: 10100 }],
  });
  assert.deepEqual(times(b), []);
});

test("a blank centisecond cue doesn't erase the last precise onset, but a marked break is firm", () => {
  const rowTimes = [1000, 3757];
  const last = row("Dusk falls", rowTimes);
  for (const [marker, expected] of [
    ["", rowTimes],
    ["[Instrumental]", [1000]],
    ["♪", [1000]],
  ]) {
    const [line] = read("[00:01.12]Dusk falls!\n[00:03.75]" + marker, last);
    assert.deepEqual(times(line), expected);
  }
});
test("a repeated word at an insertion cannot steal the time of its neighbor", () => {
  const [cut] = read(
    "[00:01.06]Glass birds turn back",
    row("Glass birds turn back back", [...stamps, 1950]),
  );
  assert.deepEqual(times(cut), stamps.slice(0, 3));
  const [extra] = read("[00:01.05]Glass birds turn back back", glass);
  assert.deepEqual(times(extra), stamps.slice(0, 3));
});

test("matching is one-to-one, local and ordered, never just nearest text", () => {
  const echo = row("go", [1000]);
  const stamps = (lrc, ...rows) => read(lrc, ...rows).map(times);
  assert.deepEqual(stamps("[00:00.900]Go!\n[00:01.100]Go!", echo), [[], []]);
  assert.deepEqual(stamps("[00:01.100]Go!", echo, row("go", [1200])), [[]]);
  assert.deepEqual(
    stamps("[00:01]Go!\n[00:01.300]Go!", echo, row("go", [1300])),
    [[1000], [1300]],
  );
  assert.deepEqual(stamps("[00:01]Go!\n[00:04]Go!", row("go", [4050]), echo), [
    [1000],
    [4050],
  ]);
  assert.deepEqual(
    stamps("[00:01]Go!\n[00:01]Stop!", echo, row("stop", [1040])),
    [[1000], [1040]],
  );
  assert.deepEqual(
    stamps(
      "[00:00.950]Go\n[00:01.100]Wait",
      row("go", [1130]),
      row("wait", [920]),
    ),
    [[], []],
  );
  assert.deepEqual(stamps("[00:03]Go!", echo), [[]]);
  assert.deepEqual(stamps("[00:01]Glass birds fly home", glass), [[]]);
  assert.deepEqual(
    stamps("[00:01]Go go go", row("go go go go", [1000, 1300, 1600, 1900])),
    [[]],
  );
  assert.deepEqual(stamps("Go", echo), [[]]);
});

test("inline stamps and ends survive, and collapsed provider words don't flash together", () => {
  const lines = read(
    "[00:01]<00:01.020>Glass birds <00:01.500>turn back<00:02.600>",
    glass,
  );
  assert.deepEqual(times(lines[0]), [1020, 1190, 1500, 1680]);
  assert.equal(lines[0].segments.at(-1).end, 2600);
  const squeezed = read(
    "[00:01.010]Glass birds turn back!",
    row(glass.text, [1000, 1005, 1010, 1650]),
  );
  const hits = hitsFor(squeezed, phrases(squeezed, {}, null), true, 0, 12000);
  assert.deepEqual(
    hits.map((h) => h.origin),
    ["source", "estimated", "estimated", "source"],
  );
  assert.equal(hits[0].at, 1000);
  assert.equal(hits[3].at, 1650);
  assert.ok(hits.slice(1).every((h, i) => h.at - hits[i].at > 75));
});

test("the next voice's word start, not its line cue, bounds a final syllable across a downbeat", () => {
  const lines = read(
    "[00:01.800]Paper\n[00:02]Birds",
    row("Paper", [1800]),
    row("Birds", [2200]),
  );
  const hits = hitsFor(lines, phrases(lines, {}, dictionary), true, 0, 12000);
  assert.ok(hits[1].at > 2000 && hits[1].at < 2200);
  assert.equal(release(hits[1]), 2200);
  assert.equal(hits[2].at, 2200);
});

test("a word end stays on the matched word, not a revised neighbor or the next bar", () => {
  const data = row("Glass birds turn back", stamps);
  data.words[1].end_ms = 1380;
  for (const source of [
    "[00:01.060]Glass birds fly back",
    "[00:01]Glass <00:01.190>birds fly back",
  ]) {
    const lines = read(source, data);
    const hits = hitsFor(lines, phrases(lines, {}, null), true, 0, 12000);
    assert.equal(hits[1].end, 1380);
    assert.equal(hits[2].origin, "estimated");
    assert.ok(hits[2].at >= 1380 && hits[2].at < 1680);
    assert.equal(hits[2].end, undefined);
    assert.equal(hits[3].at, 1680);
  }
  const lines = read("[00:01.890]Cold glass birds\n[00:02.000][Instrumental]");
  const hits = hitsFor(lines, phrases(lines, {}, null), true, 0, 12000);
  assert.ok(hits.every((h) => h.at < 2000 && release(h) <= 2000));
});

test("unknown durations follow nearby onsets but never paint a sustain or spill into a rest", () => {
  const lines = read(
    "[00:01.810]paper boat\n[00:02.520][Instrumental]\n[00:10]dawn",
    row("Paper boat", [1800, 2320]),
  );
  for (const detail of [true, false]) {
    const hits = hitsFor(
      lines,
      phrases(lines, {}, dictionary),
      detail,
      35,
      12000,
    );
    const boat = hits.at(-2);
    assert.equal(release(hits[0]), hits[1].at);
    assert.equal(release(hits.at(-3)), boat.at);
    assert.equal(release(boat), 2555);
    assert.ok(
      hits.every((h) => h.end === undefined && h.handoff === undefined),
    );
    const page = paginate(defaultGrid, hits, 12000, 0, 360, () => 20, 14);
    assert.ok(page.rows.every((r) => !r.sustain && !r.shading.length));
    assert.ok(page.events.includes(2555));
  }
  const silence = read("[00:01]go\n[00:09]back");
  const hits = hitsFor(silence, phrases(silence, {}), true, 0, 12000);
  assert.ok(release(hits[0]) > 1120 && release(hits[0]) <= 1500);
});
