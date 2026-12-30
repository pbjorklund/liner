import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";

const browserPlayer = "org.mpris.MediaPlayer2.chromium.instance1";
const first = {
  player: browserPlayer,
  source: "Chromium",
  session: "first-session",
  seekKey: "first-target",
  id: "",
  title: "Half Past Two",
  album: "Night Service",
  artist: "North Loop",
  duration: 100000,
  position: 1000,
  positionKnown: true,
  playing: true,
};
const next = { ...first, title: "Westbound", seekKey: "second-target" };
const other = {
  ...first,
  session: "another-session",
  seekKey: "other-target",
  title: "Elsewhere",
};

async function open(t) {
  const server = await readerServer(t, false);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  await page.addInitScript((track) => {
    window.track = track;
    window.seeks = [];
    window.lookups = [];
    window.polls = 0;
    window.players = [{ name: track.player, label: track.source }];
    const songs = [
      { id: 1, title: track.title, artist: track.artist },
      { id: 2, title: "Westbound", artist: track.artist },
    ];
    function playback(player) {
      window.polls++;
      window.choice = player;
      if (window.hold) {
        window.hold = false;
        return new Promise((resolve) => (window.finish = resolve));
      }
      if (player && window.track?.player !== player) return null;
      return structuredClone(window.track);
    }
    function genius(args) {
      if (args.query) return songs;
      if (args.song === 1)
        return [
          { id: 1, fragment: "First marker", body: "First explanation" },
          { id: 2, fragment: "Second marker", body: "Second explanation" },
        ];
      if (args.song === 2)
        return [{ id: 3, fragment: "West marker", body: "West explanation" }];
      return {};
    }
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        switch (cmd) {
          case "playback":
            return playback(args.player);
          case "players":
            return window.players;
          case "seek":
            window.seeks.push(args);
            window.track.position = args.positionMs;
            return;
          case "has_token":
            return true;
          case "genius":
            window.lookups.push([cmd, args]);
            return genius(args);
          case "lrclib":
            window.lookups.push([cmd, args]);
            return {
              syncedLyrics:
                args.track.title === track.title
                  ? "[00:00]First marker\n[00:33]Second marker"
                  : "[00:00]West marker",
            };
          default:
            return null;
        }
      },
    };
  }, first);
  await page.goto(server.resolvedUrls.local[0]);
  await title(page, first.title);
  return page;
}

const title = (page, name) =>
  page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
const change = (page, track) =>
  page.evaluate((update) => (window.track = update), track);
const line = (page) => page.locator(".line[aria-current]");
const live = (page, text) =>
  page.locator("article[aria-current]").filter({ hasText: text }).waitFor();
async function choose(page, player) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Playback source").selectOption(player);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.waitForFunction(
    (choice) => window.choice === choice,
    player || null,
  );
}
async function polls(page, count) {
  const end = await page.evaluate((count) => window.polls + count, count);
  await page.waitForFunction((end) => window.polls >= end, end);
}

test("browser playback matches lyrics and notes, seeks while paused and replaces both on a skip", async (t) => {
  const page = await open(t);
  await live(page, "First explanation");
  assert.equal(await line(page).innerText(), "First marker");
  assert.deepEqual(
    await page.evaluate(
      () => window.lookups.find(([cmd]) => cmd === "lrclib")[1].track,
    ),
    {
      artist: first.artist,
      title: first.title,
      album: first.album,
      duration: first.duration,
    },
  );
  await change(page, { ...first, playing: false, position: 36000 });
  await live(page, "Second explanation");
  await page.getByRole("button", { name: "First marker", exact: true }).click();
  await live(page, "First explanation");
  assert.deepEqual(await page.evaluate(() => window.seeks), [
    { player: first.player, seekKey: first.seekKey, positionMs: 0 },
  ]);
  assert.equal(await page.evaluate(() => window.track.playing), false);
  await change(page, { ...first, position: 40000 });
  await live(page, "Second explanation");
  await change(page, next);
  await title(page, next.title);
  assert.equal(await page.getByText("Second explanation").count(), 0);
  await live(page, "West explanation");
  assert.equal(await line(page).innerText(), "West marker");
  await line(page).click();
  assert.equal(
    await page.evaluate(() => window.seeks.at(-1).seekKey),
    next.seekKey,
  );
  await change(page, other);
  await title(page, other.title);
  assert.equal(
    await page.evaluate(() => localStorage.getItem("liner.player")),
    null,
  );
});

test("desktop uses the studio title for playback and the plain title for lyrics and notes", async (t) => {
  const page = await open(t);
  await live(page, "First explanation");
  const studio = { ...next, title: "Westbound (Studio)" };
  await page.evaluate(() => (window.lookups = []));
  await change(page, studio);
  await title(page, studio.title);
  await live(page, "West explanation");
  assert.equal(await line(page).innerText(), "West marker");
  const lookups = await page.evaluate(() => window.lookups);
  assert.deepEqual(
    lookups.filter(([, a]) => a.query).map(([, a]) => a.query),
    ["North Loop Westbound"],
  );
  assert.deepEqual(lookups.find(([cmd]) => cmd === "lrclib")[1].track, {
    title: next.title,
    artist: next.artist,
    album: next.album,
    duration: next.duration,
  });
  assert.deepEqual(await page.evaluate(() => window.seeks), []);
});

test("fixed browser waits across tab changes, rejects old polls and resumes only the selected session", async (t) => {
  const page = await open(t);
  await page.evaluate(() => {
    window.hold = true;
  });
  await page.waitForFunction(() => !!window.finish);
  await choose(page, browserPlayer);
  await title(page, first.title);
  await page.evaluate((track) => window.finish(track), other);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(
    await page.getByRole("heading", { level: 1 }).innerText(),
    first.title,
  );
  await change(page, next);
  await title(page, next.title);
  await live(page, "West explanation");
  const before = await page.evaluate(() => window.lookups.length);
  await change(page, other);
  const follow = page.getByRole("button", { name: "Follow current tab" });
  await follow.waitFor();
  await polls(page, 7);
  assert.equal(await page.getByRole("heading", { level: 1 }).count(), 0);
  assert.equal(await page.evaluate(() => window.lookups.length), before);
  await change(page, next);
  await live(page, "West explanation");
  await change(page, null);
  await page.getByRole("status").filter({ hasText: "Chromium" }).waitFor();
  assert.equal(await follow.count(), 0);
  assert.equal(await line(page).count(), 0);
  await change(page, other);
  await follow.waitFor();
  await follow.focus();
  await page.keyboard.press("Enter");
  await title(page, other.title);
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem("liner.player"))),
    { name: browserPlayer, label: first.source },
  );
  await page.reload();
  await title(page, first.title);
  assert.equal(await page.evaluate(() => window.choice), browserPlayer);
  await choose(page, "");
  await change(page, other);
  await title(page, other.title);
  assert.equal(
    await page.evaluate(() => localStorage.getItem("liner.player")),
    null,
  );
});

test("unknown position keeps lyrics readable without a false highlight, and a bare page title stays local", async (t) => {
  const page = await open(t);
  await live(page, "First explanation");
  await change(page, { ...first, positionKnown: false, position: 0 });
  await page.locator(".song .time").waitFor({ state: "detached" });
  assert.equal(await line(page).count(), 0);
  assert.equal(await page.locator("article[aria-current]").count(), 0);
  assert.ok(
    await page
      .getByRole("button", { name: "First marker", exact: true })
      .isVisible(),
  );
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Enter TV mode" }).click();
  const tv = page.getByRole("dialog", { name: "TV mode" });
  await tv.waitFor();
  assert.equal(await tv.getByRole("progressbar").count(), 0);
  assert.equal(await tv.locator("[aria-current]").count(), 0);
  await change(page, { ...first, position: 34000 });
  await tv
    .locator("[aria-current]")
    .filter({ hasText: "Second marker" })
    .waitFor();
  await page.keyboard.press("Escape");
  await change(page, {
    ...first,
    artist: "",
    title: "Private page",
    album: "",
    duration: 0,
  });
  await title(page, "Private page");
  await polls(page, 7);
  const sent = await page.evaluate(() => JSON.stringify(window.lookups));
  for (const field of [
    "Private page",
    first.session,
    first.seekKey,
    first.player,
  ])
    assert.ok(!sent.includes(field));
  assert.equal(await page.locator(".song .time div").count(), 0);
  await change(page, null);
  await page.getByRole("status").waitFor();
  assert.equal(await line(page).count(), 0);
});
