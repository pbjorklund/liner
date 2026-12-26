import test from "node:test";
import assert from "node:assert/strict";
import { PlaybackClock } from "../src/playbackClock.ts";
import { entry, resolve } from "../src/library.ts";
import {
  parseLrc,
  align,
  autoMatch,
  currentLine,
  reading,
} from "../src/timing.ts";

test("offsets, repeated stamps, split passages and word boundaries", () => {
  const lines = parseLrc(
    "[offset:+50]\n[00:02.30][00:01.20]One!\n[00:03]two\n[00:04]stone",
  );
  assert.deepEqual(
    lines.map((l) => l.at),
    [1150, 2250, 2950, 3950],
  );
  assert.deepEqual(
    align(lines, [{ fragment: "one" }, { fragment: "One, two" }]).map(
      (a) => a.length,
    ),
    [1, 2, 1, 0],
  );
  const a = { title: "One", artist: "Test" };
  assert.equal(autoMatch(a, [a, a]), undefined);
  assert.equal(autoMatch(a, [a]), a);
  assert.equal(autoMatch({ ...a, title: "One (feat. Guest)" }, [a]), a);
});

test("mixed timing keeps untimed passages readable and never seeks or follows them", () => {
  const input =
    "[ar:North Loop]\r\n[Intro]\n[00:02,3]Gate\nPlatform\n[00:07]Exit\n[00:07]Sortie\nStation";
  const note = { id: 2, fragment: "Gate Platform" };
  const model = reading(input, [note]);
  assert.deepEqual(model.lines, [
    { text: "[Intro]" },
    { text: "Gate", at: 2300 },
    { text: "Platform" },
    { text: "Exit\nSortie", at: 7000 },
    { text: "Station" },
  ]);
  assert.deepEqual(model.aligned, [[], [note], [note], [], []]);
  assert.equal(model.numbers.get(note.id), 1);
  assert.deepEqual(
    [undefined, 0, 2300, 5600, 7010].map((t) => currentLine(model.lines, t)),
    [-1, -1, 1, 1, 3],
  );
  assert.equal(entry("North Loop - Night.lrc", input).end, 7000);
  assert.equal(currentLine(reading("Gate\nExit", []).lines, 4500), -1);
});

const track = {
  id: "tidal://track/12",
  artist: "Fixture",
  title: "Test",
  duration: 60000,
  album: "Test",
  position: 1000,
  playing: true,
};
test("1 Hz position, duplicate polls, pause, resume, seek, stale sample and track transition", () => {
  const clock = new PlaybackClock();
  const update = (now, values = {}) =>
    clock.update({ ...track, ...values }, now);
  update(0);
  update(150);
  update(900);
  assert.equal(clock.read(950), 1950);
  update(1050, { position: 2000 });
  assert.ok(Math.abs(clock.read(1100) - 2100) < 25);
  update(1200, { position: 2000, playing: false });
  const frozen = clock.read(1200);
  assert.equal(clock.read(2100), frozen);
  update(2100, { position: 2000 });
  assert.equal(clock.read(2250), frozen + 150);
  update(2250, { position: 26000 });
  assert.equal(clock.read(2250), 26075);
  update(2400, { position: 0 });
  assert.equal(clock.read(2400), 75);
  assert.equal(clock.read(6000), 1325);
  update(6050, { id: "2", position: 0 });
  assert.equal(clock.read(6050), 0);
});
test("interpolation respects slow, fast and stationary player clocks", () => {
  for (const speed of [0, 0.5, 1.5, 2]) {
    const clock = new PlaybackClock();
    clock.update({ ...track, speed }, 0);
    assert.equal(clock.read(300), 1000 + speed * 300);
    clock.update({ ...track, speed, playing: false }, 300);
    assert.equal(clock.read(900), 1000 + speed * 300);
  }
});
test("the same song on a different player or browser tab gets its own clock", () => {
  const clock = new PlaybackClock();
  const first = { ...track, player: "desktop", seekKey: "first" };
  clock.update(first, 0);
  clock.update({ ...first, player: "browser" }, 850);
  assert.equal(clock.read(850), 1000);
  clock.update({ ...first, player: "browser", seekKey: "second" }, 1300);
  assert.equal(clock.read(1300), 1000);
});
test("library refuses ambiguity or duration mismatch, accepts tags, filenames and exact TIDAL IDs", () => {
  const line = "[00:01]a";
  const a = entry("foo.lrc", "[ar:Fixture]\n[ti:Test]\n" + line),
    b = entry("Fixture - Test.lrc", line),
    c = entry("12.lrc", line);
  assert.equal(resolve(track, [a]), a);
  assert.equal(resolve(track, [b]), b);
  assert.equal(resolve(track, [a, b]), undefined);
  assert.equal(resolve(track, [a, b, c]), c);
  assert.equal(
    resolve(track, [entry("Fixture - Test.lrc", "[length:02:00]\n" + line)]),
    undefined,
  );
  assert.deepEqual(parseLrc("[00:01]a\n[00:01]\n[00:01]b"), [
    { at: 1000, text: "a\nb" },
  ]);
});
