import test from "node:test";
import assert from "node:assert/strict";
import { PlaybackClock } from "../src/playbackClock.ts";
import { entry, resolve } from "../src/library.ts";
import { parseLrc } from "../src/timing.ts";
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
