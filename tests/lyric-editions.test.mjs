import assert from "node:assert/strict";
import test from "node:test";
import { bestEdition, lookupLyrics } from "../src/lyricLookup.ts";
import { revised, validators } from "../src/lyricsCache.ts";
import { reading } from "../src/timing.ts";
import {
  reader,
  track,
  current,
  button,
  searches,
  change,
} from "./playing-fixture.mjs";

const playing = {
  ...track,
  title: track.title + " (Studio) [2014 Remaster]",
  duration: 421200,
  position: 95000,
};
const recording = {
  trackName: track.title,
  artistName: track.artist,
  albumName: track.album,
  duration: 422,
};
const plain = {
  id: 12,
  recording,
  plainLyrics: "Platform\nMarker 4\nTunnel",
  etag: '"first"',
};
const edition = {
  ...recording,
  albumName: "Other collection",
  id: 34,
  duration: 421,
  instrumental: false,
  hasSyncedLyrics: true,
  hasPlainLyrics: true,
};
const candidates = [
  { ...edition, id: 22, duration: 423 },
  edition,
  { ...edition, id: 23, duration: 422 },
];
const timed = {
  id: edition.id,
  recording: edition,
  syncedLyrics: "[00:01]Platform\n[01:30]Marker 4\n[01:49]Tunnel",
};
const active = () => true;
const search = {
  track: { artist: track.artist, title: track.title },
  search: true,
};

test("prefer the right recording and duration, never the first search result or a tied edition", () => {
  for (const rows of [candidates, [...candidates].reverse()])
    assert.equal(bestEdition(playing, rows, true), edition);
  const reissue = {
    ...edition,
    albumName: track.album + " (2003 Reissue)",
    duration: 422,
    id: 77,
  };
  assert.equal(bestEdition(playing, [...candidates, reissue], true), reissue);
  assert.equal(
    bestEdition({ ...playing, duration: 0 }, candidates, true),
    undefined,
  );
  assert.equal(
    bestEdition({ ...playing, duration: 0 }, [reissue], true),
    reissue,
  );
  assert.equal(
    bestEdition(playing, [...candidates, { ...edition, id: 89 }], true),
    undefined,
  );
  for (const change of [
    { artistName: "South Loop" },
    { trackName: "Different" },
    { trackName: track.title + " (Live)" },
    { albumName: "Live on stage" },
    { trackName: track.title + " (Mix)" },
    { instrumental: true },
    { duration: 410 },
    { duration: "421" },
    { hasSyncedLyrics: "false" },
    { duration: null },
    { id: 0 },
    { hasSyncedLyrics: false },
  ])
    assert.equal(
      bestEdition(playing, [{ ...edition, ...change }], true),
      undefined,
    );
});
test("an album miss can recover a plain copy when two timed releases tie", async () => {
  const album = {
    ...recording,
    id: plain.id,
    instrumental: false,
    hasPlainLyrics: true,
    hasSyncedLyrics: false,
  };
  const rows = [
    null,
    { candidates: [edition, { ...edition, id: 78 }, album] },
    plain,
  ];
  const calls = [];
  const result = await lookupLyrics(
    playing,
    undefined,
    async (request) => {
      calls.push(request);
      return rows.shift();
    },
    active,
  );
  assert.equal(result, plain);
  assert.deepEqual(calls.at(-1).revision, { id: plain.id });
});
test("failed, stale and rate-limited fallback requests preserve the plain album lyrics", async () => {
  for (const reply of [
    null,
    { ...timed, id: 24 },
    { ...timed, recording: { ...edition, artistName: "Wrong" } },
    { ...timed, recording: { ...edition, albumName: "Live" } },
    { ...timed, recording: undefined },
    { ...timed, syncedLyrics: "invalid" },
  ]) {
    const rows = [plain, { candidates }, reply];
    assert.equal(
      await lookupLyrics(playing, undefined, async () => rows.shift(), active),
      plain,
    );
  }
  let calls = 0;
  const limit = async () => {
    if (++calls === 1) return plain;
    throw Error("429");
  };
  assert.equal(await lookupLyrics(playing, undefined, limit, active), plain);
  assert.equal(calls, 2);
  await assert.rejects(lookupLyrics(playing, undefined, limit, active), /429/);
  assert.equal(calls, 3);
  for (const stop of [1, 2]) {
    const rows = [plain, { candidates }, timed];
    assert.equal(
      await lookupLyrics(
        playing,
        undefined,
        async () => rows.shift(),
        () => 3 - rows.length < stop,
      ),
      plain,
    );
    assert.equal(rows.length, 3 - stop);
  }
});
test("plain text never invents timing or replaces timed work, and can upgrade after a 304", async () => {
  const cached = revised("fixture", undefined, plain, 1);
  const model = reading(cached.source, [{ id: 2, fragment: "Marker 4" }]);
  assert.equal(model.timed, false);
  assert.equal(model.aligned[1][0].id, 2);
  assert.equal(cached.plain, true);
  assert.equal(validators(cached).etag, plain.etag);
  const rows = [{ unchanged: true }, { candidates }, timed];
  const reply = await lookupLyrics(
    playing,
    cached,
    async () => rows.shift(),
    active,
  );
  const upgraded = revised("fixture", cached, reply, 2);
  assert.equal(upgraded.source, timed.syncedLyrics);
  assert.equal(upgraded.revision.id, edition.id);
  assert.equal(revised("fixture", upgraded, plain, 3), upgraded);
  assert.equal(
    revised("fixture", upgraded, { ...plain, id: edition.id }, 3),
    upgraded,
  );
  for (const plainLyrics of ["  ", "\0", "[00:01]fake", "x".repeat(500001)])
    assert.throws(() =>
      revised("fixture", undefined, { ...plain, plainLyrics }, 2),
    );
});
test("Android uses album text to fall back to another release's timing and remembers the verified ID", async (t) => {
  const page = await reader(t, {
    track: playing,
    lyricReplies: [plain, { candidates }, timed],
  });
  await current(page).filter({ hasText: "Marker 4" }).waitFor();
  assert.deepEqual(await searches(page), ["North Loop Half Past Two"]);
  const request = {
    artist: track.artist,
    title: track.title,
    album: track.album,
    duration: playing.duration,
  };
  assert.deepEqual(await page.evaluate(() => window.state.lyrics), [
    { track: request },
    search,
    { track: request, revision: { id: edition.id } },
  ]);
  await page
    .locator(".inline-note[aria-current]")
    .getByText("Note 1")
    .waitFor();
  await page.reload();
  await current(page).filter({ hasText: "Marker 4" }).waitFor();
  await page.waitForFunction(() => window.state.lyrics.length > 0);
  assert.deepEqual(await page.evaluate(() => window.state.lyrics[0].revision), {
    id: edition.id,
  });
});
test("Android keeps ambiguous matches readable offline, with no fake highlights, and clears them", async (t) => {
  const page = await reader(t, {
    track: playing,
    lyricReplies: [plain, { candidates: [edition, { ...edition, id: 49 }] }],
  });
  await page.getByText("Untimed lyrics · LRCLIB").waitFor();
  assert.equal(await current(page).count(), 0);
  await page.locator('[data-line="1"] + details').getByText("Note 1").waitFor();
  assert.equal(await page.evaluate(() => window.state.lyrics.length), 2);
  await page.evaluate(() => {
    sessionStorage.launch = JSON.stringify({ track: null, offline: true });
  });
  await page.reload();
  await page.getByText("Marker 4", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.state.lyrics), []);
  await button(page, "Settings").click();
  await button(page, "Clear saved songs").click();
  await button(page, "Confirm clear").click();
  await page.getByText("Saved songs cleared.").waitFor();
  await page.reload();
  await page.getByRole("searchbox").waitFor();
  assert.equal(await page.getByText("Marker 4", { exact: true }).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.state.lyrics), []);
});
test("a skip during edition discovery never fetches a discarded candidate", async (t) => {
  const page = await reader(t, {
    track: playing,
    lyricReplies: [plain, { candidates }, timed],
    hold: "lyrics",
  });
  await page.waitForFunction(() => window.state.held.length === 1);
  await page.evaluate(() => window.state.held.shift()());
  await page.waitForFunction(() => window.state.held.length === 1);
  await change(page, { track: null }, "liner-resume");
  await page.locator(".time").waitFor({ state: "detached" });
  await page.evaluate(() => window.state.held.shift()());
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await page.evaluate(() => window.state.lyrics.length), 2);
});
