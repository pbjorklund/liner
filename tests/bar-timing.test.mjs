import test from "node:test";
import assert from "node:assert/strict";
import { dictionary } from "cmu-pronouncing-dictionary";
import { currentLine, reading } from "../src/timing.ts";
import {
  tapTempo,
  measures,
  location,
  measureAt,
  defaultGrid,
} from "../src/barGrid.ts";
import { phrases, hitsFor, lyricLines } from "../src/barLyrics.ts";
import { rhymes } from "../src/barRhymes.ts";
import { revised } from "../src/lyricsCache.ts";
import { paginate, floorIndex } from "../src/barRows.ts";
import { PlaybackClock } from "../src/playbackClock.ts";

const read = (source, file) => lyricLines(source, file, 10000);
const grid = { ...defaultGrid, start: 1000 };
test("beat map projects pickups, variable meter, offbeats, drift and exact downbeats", () => {
  const rows = measures(grid, 8500, 0);
  assert.deepEqual(
    rows.map((r) => r.start),
    [-1000, 1000, 3000, 5000, 7000],
  );
  assert.deepEqual(
    [2999, 3000, 3001].map((t) => rows[measureAt(rows, t)].number),
    [1, 2, 2],
  );
  assert.equal(location(rows[1], 2875).x, 15 / 16);
  assert.deepEqual(location(rows[2], 3030), { beat: 1, x: 0.015 });
  const anchored = measures(
    {
      ...grid,
      anchors: [
        { bar: 2, beat: 1, at: 3000 },
        { bar: 3, beat: 1, at: 5080, meter: "6/8", bpm: 100 },
        { bar: 4, beat: 1, at: 6280, meter: "3/4", bpm: 60 },
      ],
    },
    10000,
    0,
  );
  assert.deepEqual(anchored[2].beats, [3000, 3520, 4040, 4560, 5080]);
  assert.deepEqual(anchored[3].beats, [5080, 5680, 6280]);
  assert.deepEqual(anchored[4].beats, [6280, 7280, 8280, 9280]);
  const long = measures({ ...grid, bpm: 137 }, 620000, 0);
  assert.ok(
    Math.abs(long[344].start - (1000 + (343 * 4 * 60000) / 137)) < 0.001,
  );
  assert.equal(tapTempo([100, 600, 1100, 2200]), 120);
  assert.equal(tapTempo([100, 600, 1100]), undefined);
  for (const bpm of [0, Infinity, NaN, 999999])
    assert.throws(() => measures({ ...grid, bpm }, 1000, 0));
  assert.throws(() =>
    measures({ ...grid, anchors: [{ bar: 2, beat: 1, at: 10 }] }, 5000, 0),
  );
  assert.throws(() => measures(grid, 30000000, 0));
});
test("one word across two measures preserves its syllables, supplied end and offset exactly once", () => {
  const source =
    "[offset:+50]\n[00:02.825]<00:02.825>pa<00:02.980>per<00:03.220>\n[00:02.825]Echo\nStill here";
  const lines = read(source),
    p = phrases(lines, {});
  const words = hitsFor(lines, p, false, 100, 10000),
    parts = hitsFor(lines, p, true, 100, 10000);
  assert.deepEqual(
    words.map((h) => h.at),
    [2875, 2875],
  );
  assert.equal(words[0].end, 3270);
  assert.deepEqual(
    parts.filter((h) => h.origin !== "estimated").map((h) => h.at),
    [2875, 2875, 3030],
  );
  assert.equal(
    parts.find((h) => h.origin === "estimated").units[0].text,
    "cho",
  );
  const page = paginate(grid, parts, 10000, 0, 500, (s) => s.length * 10, 20);
  assert.equal(page.rows[1].hits[1].lane, 1);
  assert.equal(page.rows[2].hits[0].units[0].text, "per");
  const model = reading(source, [{ id: 5, fragment: "paper Echo" }]);
  assert.equal(model.lines[0].text, "paper\nEcho");
  assert.equal(model.lines[1].at, undefined);
  assert.equal(currentLine(model.lines, 4000), 0);
  assert.equal(model.numbers.get(5), 1);
  assert.ok(
    read("[00:01][00:03]<00:01>Repeat").every((l) => !l.segments.length),
  );
  assert.equal(read("[00:01]<00:01.5>two <00:01>one")[0].segments.length, 0);
  assert.equal(read("[00:01]<00:01>e<00:01.5>\u0301")[0].segments.length, 0);
});
test("fitting a bar keeps each onset in its beat and never adds a second lane", () => {
  const lines = read(
    "[00:00]<00:00>pa<00:00.15>per <00:00.20>birds <00:00.750>go <00:01.999>slow\n[00:00]Sky\n[00:02]Truuuuuuuuuuuuuth",
  );
  const hits = hitsFor(lines, phrases(lines, {}, null), true, 0, 10000);
  const measure = (s) => s.length * 10;
  const desktop = paginate(defaultGrid, hits, 10000, 0, 300, measure, 18);
  for (const width of [160, 284, 370, 667]) {
    const page = paginate(defaultGrid, hits, 10000, 0, width, measure, 18, 3);
    assert.deepEqual(page.events, desktop.events);
    assert.deepEqual(page.places, desktop.places);
    assert.deepEqual(
      page.rows[0].cells.map((c) => c.hits.map((h) => h.at)),
      [[0, 0, 150, 200], [750], [], [1999]],
    );
    assert.ok(page.rows[0].hits[0].continues);
    assert.equal(page.rows[0].cells[0].hits[0].x, 0);
    const go = page.rows[0].cells[1].hits[0];
    assert.ok(
      Math.abs(
        go.x + go.width / 2 - (Math.floor(width / 4) - 2 * page.inset - 1) / 2,
      ) < 1,
    );
    for (const row of page.rows) {
      const limit = width / row.cells.length - 2 * page.inset;
      for (const cell of row.cells) {
        let right = 0;
        for (const h of cell.hits) {
          assert.equal(h.lane, 0);
          assert.ok(h.x >= right && h.width > 0);
          right = h.x + h.width;
          assert.ok(right <= limit);
        }
      }
    }
  }
});
const file = `version: '1.0'
metadata: {artist: A, title: B}
lines:
- start_ms: 1006
  text: Blue rain
  words:
  - {text: 'Blue ', start_ms: 1006, end_ms: 1550}
  - {text: rain, start_ms: 1444}
`;
const lrc = "[00:01]Blue rain";
test("Lyricsfile precision, untrusted YAML, revision changes and matching plain tails", () => {
  const times = (f) => read(lrc, f)[0].segments.map((p) => p.at);
  assert.deepEqual(times(file), [1006, 1444]);
  for (const bad of [
    file.replace("1.0", "2.0"),
    file.replace("title: B", "offset_ms: 100"),
    file.replace("1006", "2000"),
    file.replace("1444", "900"),
    file.replace("Blue ", "Green "),
    file.replace("Blue ", "blue "),
    file + "---\nfoo: bar",
    file + "test: !custom 1",
    file + "x: &x [1]\ny: *x",
    file + "x: 1\nx: 2",
    file + "x: " + "[".repeat(15) + "]".repeat(15),
    file + "x: " + "a".repeat(500001),
  ])
    assert.deepEqual(times(bad), []);
  const row = {
    syncedLyrics: lrc,
    id: 4,
    lyricsfile: file,
    hasWordSync: true,
    plainLyrics: "Blue rain\nLost tail",
  };
  const first = revised("a", undefined, row, 1);
  assert.equal(first.source, lrc + "\nLost tail");
  const second = revised(
    "a",
    first,
    { ...row, lyricsfile: file.replace("1444", "1445") },
    2,
  );
  assert.deepEqual(times(second.lyricsfile), [1006, 1445]);
  assert.equal(revised("a", second, { unchanged: true }, 3), second);
  assert.equal(revised("a", second, { ...row, id: 12 }, 4), second);
});
function groups(source, filter = "both", changes = {}, near = false) {
  const p = phrases(read(source), changes);
  const { families } = rhymes(p, dictionary, filter, near);
  return p.flatMap((row) => row.units.map((u) => families.get(u.id)?.[0]));
}
test("internal, end, slant and compound sounds use phonetics, not spelling or bar boundaries", () => {
  const passage = "glow snow night\nflow rain\nbright light\ntrain";
  const [glow, snow, night, flow, rain, bright, light, train] = groups(passage);
  assert.ok(glow && rain && light);
  assert.deepEqual(
    [snow, flow, bright, night, train],
    [glow, glow, light, light, rain],
  );
  assert.equal(new Set([glow, rain, night]).size, 3);
  assert.deepEqual(groups("night\nlight\nrain\ntrain"), [
    night,
    night,
    rain,
    rain,
  ]);
  assert.deepEqual(groups("night\nrain\ntrain\nlight"), [
    night,
    rain,
    rain,
    night,
  ]);
  const split = groups("[00:01]<00:01>to<00:01.5>night\n[00:02]light");
  assert.deepEqual(split, [undefined, night, night]);
  assert.equal(groups(passage, "ends")[0], undefined);
  assert.equal(groups(passage, "internal")[7], undefined);
  assert.deepEqual(
    groups("love\nmove\nread\nred\nlife\nlight"),
    Array(6).fill(undefined),
  );
  assert.ok(
    groups("read\nred", "both", { "0:0": { pronunciation: "R EH1 D" } })[0],
  );
  assert.ok(groups("light\nlife", "both", {}, true)[0].startsWith("near:"));
  assert.equal(groups("motion\nocean")[0], "OW1 SH AH0 N");
  assert.equal(new Set(groups("blue bird\nnew word")).size, 1);
  assert.ok(groups("blue bird\nnew word")[0]);
  assert.deepEqual(groups("echo\necho"), Array(4).fill(undefined));
  assert.deepEqual(
    groups("東京\n東京湾", "both", {
      "0:0": { family: "@x" },
      "1:0": { family: "@x" },
    }).slice(0, 2),
    ["@x", "@x"],
  );
});
test("a bounded clock and frame samples retain every sixteenth during sparse polls", () => {
  const clock = new PlaybackClock();
  const track = {
    playing: true,
    id: "abc",
    artist: "North Loop",
    album: "Night Service",
    title: "Clock",
    duration: 4500,
    position: 0,
  };
  clock.update(track, 0);
  const events = Array.from({ length: 9 }, (_, i) => i * 125),
    seen = new Map();
  for (let tick = 0; tick <= 61; tick++) {
    const time = clock.read((tick * 1000) / 60);
    const hit = events[floorIndex(events, time, (v) => v)];
    if (!seen.has(hit)) seen.set(hit, time - hit);
  }
  assert.equal(seen.size, 9);
  assert.ok(Math.max(...seen.values()) <= 1000 / 60 + 0.001);
  clock.update({ ...track, speed: 2 }, 1000);
  assert.equal(clock.read(1100), 1200);
  clock.update({ ...track, playing: false }, 1100);
  assert.equal(clock.read(1400), 1200);
});
