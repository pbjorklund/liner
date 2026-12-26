import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";

const track = {
  id: "track-1",
  title: "Half Past Two",
  artist: "North Loop",
  album: "Night Service",
  app: "Player",
  player: "test.player",
  playing: true,
  position: 40000,
  duration: 203000,
};
const next = { ...track, id: "track-2", title: "Gate", position: 100 };
const songs = [track, next, { ...track, title: "Westbound" }].map(
  ({ title, artist }, index) => ({
    id: index + 1,
    title,
    artist,
    url: `https://genius.com/songs/${index + 1}`,
  }),
);

async function reader(t, initial = {}) {
  const server = await readerServer(t, true);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 375, height: 760 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(
    ({ track, songs, initial }) => {
      localStorage.setItem("liner.guide.seen", "1");
      const state = (window.state = {
        connected: sessionStorage.disconnected !== "yes",
        access: true,
        track,
        calls: [],
        searches: [],
        lyrics: [],
        settings: 0,
        held: [],
        ...initial,
      });
      function response(action, value) {
        switch (action) {
          case "sign_in_ready":
            return false;
          case "connected":
            return state.connected;
          case "save":
            sessionStorage.disconnected = value ? "no" : "yes";
            return (state.connected = Boolean(value));
          case "now_playing_enabled":
            return state.access;
          case "now_playing":
            return state.track;
          case "search":
            state.searches.push(value);
            return state.hits ?? songs.filter((s) => value.includes(s.title));
          case "song":
            return { description: `Summary ${value}`, albumName: "Alternate" };
          case "notes":
            return [
              {
                id: Number(value),
                fragment: "Marker 4",
                body: `Note ${value}`,
              },
            ];
          case "lyrics": {
            const payload = JSON.parse(value);
            state.lyrics.push(payload);
            const id = songs.find((s) => s.title === payload.track.title)?.id;
            const lines = Array.from(
              { length: 10 },
              (_, n) => `[0${Math.floor(n / 6)}:${n % 6}0]Marker ${n} ${id}`,
            );
            return { id, syncedLyrics: lines.join("\n") };
          }
          default:
            throw Error("Unexpected request: " + action);
        }
      }
      window.LinerAndroid = {
        listenerSettings: () => (state.settings += 1),
        request(id, action, value) {
          state.calls.push(action);
          const result = structuredClone(response(action, value));
          const reply = () => window.linerReply(id, result);
          if (state.hold === action) state.held.push(reply);
          else queueMicrotask(reply);
        },
      };
    },
    { track, songs, initial },
  );
  await page.goto(server.resolvedUrls.local[0] + "phone.html");
  return page;
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const summary = (page, id) => page.getByText(`Summary ${id}`, { exact: true });
const current = (page) => page.locator(".line[aria-current]");
const searches = (page) => page.evaluate(() => window.state.searches);
async function change(page, values, event) {
  await page.evaluate(
    ([values, event]) => {
      Object.assign(window.state, values);
      if (event) window.dispatchEvent(new Event(event));
    },
    [values, event],
  );
}
async function polls(page, count = 2) {
  const before = await page.evaluate(
    () => window.state.calls.filter((a) => a === "now_playing").length,
  );
  await page.waitForFunction(
    (target) =>
      window.state.calls.filter((a) => a === "now_playing").length >= target,
    before + count,
  );
}

function atReadingLine(page) {
  return page.waitForFunction(() => {
    const rect = document.querySelector(".row.live")?.getBoundingClientRect();
    return rect && Math.abs(rect.top + rect.height / 2 - innerHeight / 4) < 2;
  });
}

// Track changes come from polling, not simulated activity resumes.
test("Android opens the playing song on grant and follows skips, pause, seek and loss of access", async (t) => {
  const page = await reader(t, { access: false });
  await button(page, "Allow").tap();
  await page.waitForFunction(() => window.state.settings === 1);
  assert.equal(
    await page.evaluate(() => window.state.calls.includes("now_playing")),
    false,
  );
  await change(page, { access: true }, "liner-resume");
  await summary(page, 1).waitFor();
  assert.equal(await page.locator(".now-playing nav").count(), 0);
  await current(page).filter({ hasText: "Marker 4 1" }).waitFor();
  await page
    .locator(".inline-note[aria-current]")
    .getByText("Note 1")
    .waitFor();
  await atReadingLine(page);
  await page.keyboard.press("Home");
  await button(page, "Resume live").waitFor();
  await page.waitForFunction(() => window.scrollY === 0);
  assert.deepEqual(await page.evaluate(() => window.state.lyrics), [
    {
      track: {
        title: track.title,
        artist: track.artist,
        album: track.album,
        duration: track.duration,
      },
    },
  ]);
  await change(page, { track: { ...track, playing: false, position: 14000 } });
  await current(page).filter({ hasText: "Marker 1 1" }).waitFor();
  await page.getByText("0:14", { exact: true }).waitFor();
  await polls(page);
  assert.equal(await page.locator(".time span").first().innerText(), "0:14");
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  await button(page, "Resume live").tap();
  await atReadingLine(page);
  await change(page, { track: { ...track, position: 85000 } });
  await current(page).filter({ hasText: "Marker 8 1" }).waitFor();
  assert.deepEqual(await searches(page), ["North Loop Half Past Two"]);
  await change(page, { track: next });
  await summary(page, 2).waitFor();
  assert.equal(await summary(page, 1).count(), 0);
  assert.equal(await page.getByText("Note 1", { exact: true }).count(), 0);
  await current(page).filter({ hasText: "Marker 0 2" }).waitFor();
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "North Loop Gate",
  ]);
  await change(page, { track: null });
  await page.getByRole("searchbox").waitFor();
  await page
    .getByRole("status")
    .filter({ hasText: /No song/ })
    .waitFor();
  await change(page, { track });
  await summary(page, 1).waitFor();
  await change(page, { access: false });
  await button(page, "Not now").tap();
  await page.reload();
  await page.getByRole("searchbox").waitFor();
  assert.equal(await page.locator(".now-playing").count(), 0);
  assert.deepEqual(await searches(page), []);
  await button(page, "Settings").tap();
  await button(page, "Manage notification access").tap();
  await page.waitForFunction(() => window.state.settings === 1);
  await change(page, { access: true }, "liner-resume");
  await summary(page, 1).waitFor();
});

test("Android resumes at the latest song and ignores old searches and notes", async (t) => {
  const page = await reader(t, { hold: "search" });
  await page.waitForFunction(() => window.state.held.length === 1);
  await change(page, { track: next, hold: "notes" });
  await summary(page, 2).waitFor();
  await page.waitForFunction(() => window.state.held.length === 2);
  await change(
    page,
    { track: { ...track, title: "Skipped" }, hold: null },
    "liner-pause",
  );
  await page.waitForFunction(() => !document.querySelector(".time"));
  const reads = await page.evaluate(() => window.state.calls.length);
  await page.evaluate(
    () => new Promise((resolve) => setTimeout(resolve, 1200)),
  );
  const background = await page.evaluate(
    (from) => window.state.calls.slice(from),
    reads,
  );
  assert.deepEqual(background, []);
  await change(
    page,
    { track: { ...track, title: "Westbound" } },
    "liner-resume",
  );
  await summary(page, 3).waitFor();
  await page.evaluate(() =>
    window.state.held.splice(0).forEach((reply) => reply()),
  );
  await polls(page);
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "North Loop Gate",
    "North Loop Westbound",
  ]);
  assert.equal(
    await page.getByRole("heading", { level: 1 }).innerText(),
    "Westbound",
  );
  assert.deepEqual(await page.locator(".inline-note .body").allTextContents(), [
    "Note 3",
  ]);
});

test("Only a unique title and artist match opens, and browsing lasts until the next track", async (t) => {
  const page = await reader(t, {
    // Keep this a cache miss even if the first page stays open long enough
    // for a lyric lookup. A saved match would correctly mask the later 429.
    hold: "lyrics",
    hits: [{ ...songs[0], id: 8, artist: "Other" }, songs[0]],
  });
  await summary(page, 1).waitFor();
  await button(page, "← Search results").tap();
  await polls(page);
  await page.getByRole("searchbox").fill("Westbound");
  await change(page, { hits: null });
  await page.getByRole("searchbox").press("Enter");
  await button(page, "Westbound · North Loop").click();
  await summary(page, 3).waitFor();
  await change(page, {}, "liner-resume");
  await polls(page);
  assert.ok(await summary(page, 3).isVisible());
  assert.equal(await current(page).count(), 0);
  await change(page, { track: next, hits: [songs[1], { ...songs[1], id: 9 }] });
  const choices = page.getByRole("button", { name: "Gate · North Loop" });
  await choices.nth(1).waitFor();
  assert.equal(await page.locator(".summary").count(), 0);
  await choices.first().tap();
  await summary(page, 2).waitFor();
  await change(page, { track, hits: [songs[1]] });
  await button(page, "Gate · North Loop").waitFor();
  assert.equal(await page.locator(".summary").count(), 0);
  await change(page, { hits: "Genius returned HTTP 429." });
  await button(page, "Retry match").click();
  await page.getByRole("alert").filter({ hasText: "429" }).waitFor();
  await change(page, { hits: null });
  await button(page, "Retry match").click();
  await summary(page, 1).waitFor();
});

test("Paused startup waits for playback, and a late permission or search reply can't reopen a revoked session", async (t) => {
  const page = await reader(t, { track: { ...track, playing: false } });
  await button(page, "Follow this song").waitFor();
  await polls(page, 3);
  assert.deepEqual(await searches(page), []);
  await change(page, { hold: "now_playing", track: next });
  await page.waitForFunction(() => window.state.held.length === 1);
  await change(page, { hold: "search", track }, "liner-resume");
  await page.waitForFunction(() => window.state.held.length === 2);
  await change(page, { access: false });
  await button(page, "Allow").waitFor();
  await page.evaluate(() => window.state.held.splice(0).forEach((fn) => fn()));
  await page.getByRole("searchbox").fill("Westbound");
  await change(page, { hold: null });
  await page.getByRole("searchbox").press("Enter");
  await button(page, "Westbound · North Loop").waitFor();
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "Westbound",
  ]);
  assert.equal(
    await page.evaluate(() => window.state.calls.includes("song")),
    false,
  );
});

test("The reader stays put while browsing and skips superseded tracks before searching", async (t) => {
  const page = await reader(t);
  await current(page).filter({ hasText: "Marker 4 1" }).waitFor();
  await page.keyboard.press("Home");
  await button(page, "Resume live").waitFor();
  await page.waitForFunction(() => window.scrollY === 0);
  await change(page, {}, "liner-pause");
  await page.waitForFunction(() => !document.querySelector(".time"));
  await change(page, { track: { ...track, position: 78000 } }, "liner-resume");
  await current(page).filter({ hasText: "Marker 7 1" }).waitFor();
  await polls(page);
  assert.ok(await button(page, "Resume live").isVisible());
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  assert.deepEqual(await searches(page), ["North Loop Half Past Two"]);
  await change(page, { track: next }, "liner-resume");
  await page
    .locator(".now-playing")
    .getByRole("heading", { name: "Gate" })
    .waitFor();
  await change(
    page,
    { track: { ...track, title: "Westbound" } },
    "liner-resume",
  );
  await summary(page, 3).waitFor();
  await current(page).filter({ hasText: "Marker 4 3" }).waitFor();
  assert.equal(await button(page, "Resume live").count(), 0);
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "North Loop Westbound",
  ]);
});

test("A new player takes over while the reader is open, including after a failed read", async (t) => {
  const page = await reader(t, { track: { ...track, artist: "" } });
  await page.getByRole("alert").waitFor();
  assert.deepEqual(await searches(page), []);
  await change(page, { track: { ...track, positionKnown: false } });
  await summary(page, 1).waitFor();
  await page.getByText("Marker 4 1", { exact: true }).waitFor();
  assert.equal(await current(page).count(), 0);
  assert.equal(await page.locator(".time").count(), 0);
  await change(page, {
    track: {
      ...track,
      app: "Browser",
      player: "test.browser",
      position: 10500,
    },
  });
  await page
    .locator(".mast")
    .getByText(/Browser/)
    .waitFor();
  await current(page).filter({ hasText: "Marker 1 1" }).waitFor();
  await change(page, { track: "Permission read failed." });
  await page
    .getByRole("status")
    .filter({ hasText: /access/ })
    .waitFor();
  assert.equal(await page.locator(".summary").count(), 0);
  await change(page, { track: next });
  await summary(page, 2).waitFor();
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "North Loop Half Past Two",
    "North Loop Gate",
  ]);
});

test("Starting a manually opened song keeps its local lyrics and follows the next track", async (t) => {
  const page = await reader(t, { track: null });
  await page.getByRole("searchbox").fill(track.title);
  await page.getByRole("searchbox").press("Enter");
  await button(page, "Half Past Two · North Loop").click();
  await summary(page, 1).waitFor();
  await page.getByLabel("Open lyrics · LRC or TXT").setInputFiles({
    name: "mine.lrc",
    mimeType: "text/plain",
    buffer: Buffer.from("[00:02]Local opening\n[00:30]Local passage"),
  });
  await page.getByText("Local passage").waitFor();
  await change(page, { track });
  await current(page).filter({ hasText: "Local passage" }).waitFor();
  await polls(page, 3);
  assert.deepEqual(await searches(page), [track.title]);
  assert.equal(
    await page.evaluate(
      () => window.state.calls.filter((a) => a === "notes").length,
    ),
    1,
  );
  await change(page, { track: next });
  await current(page).filter({ hasText: "Marker 0 2" }).waitFor();
  assert.equal(await page.getByText("Local passage").count(), 0);
});

test("The clock advances between samples and stops at the next pause", async (t) => {
  const page = await reader(t);
  await current(page).filter({ hasText: "Marker 4 1" }).waitFor();
  // Hold the next native poll. Only the reader clock can cross the timestamp.
  await page.evaluate((track) => {
    const request = window.LinerAndroid.request;
    window.LinerAndroid.request = (id, action, value) => {
      request(id, action, value);
      if (action === "now_playing") window.state.hold = action;
    };
    window.state.track = { ...track, position: 49200 };
  }, track);
  await page.waitForFunction(() => window.state.held.length === 1);
  await current(page).filter({ hasText: "Marker 5 1" }).waitFor();
  await change(
    page,
    { hold: null, track: { ...track, position: 49900, playing: false } },
    "liner-resume",
  );
  await page
    .locator(".mast")
    .getByText(/Paused/)
    .waitFor();
  await page.evaluate(() => window.state.held.shift()());
  await current(page).filter({ hasText: "Marker 4 1" }).waitFor();
  assert.deepEqual(await searches(page), ["North Loop Half Past Two"]);
});

test("A local file wins for its track, not the next one; disconnect stops automatic lookups", async (t) => {
  const page = await reader(t, { connected: false });
  await page.getByRole("heading", { name: track.title }).waitFor();
  await polls(page);
  assert.deepEqual(await searches(page), []);
  await page.locator("input[type=file]").setInputFiles({
    name: "local.lrc",
    mimeType: "text/plain",
    buffer: Buffer.from("[00:02]Private marker"),
  });
  await current(page).filter({ hasText: "Private marker" }).waitFor();
  await button(page, "Connect Genius").click();
  await page.getByText("Use an existing token").click();
  await page.getByLabel("Genius client access token").fill("fixture");
  await button(page, "Save").click();
  await summary(page, 1).waitFor();
  await current(page).filter({ hasText: "Private marker" }).waitFor();
  await polls(page);
  assert.deepEqual(await page.evaluate(() => window.state.lyrics), []);
  await change(page, { track: next });
  await current(page).filter({ hasText: "Marker 0 2" }).waitFor();
  assert.equal(await page.getByText("Private marker").count(), 0);
  await button(page, "Settings").tap();
  await button(page, "Disconnect").tap();
  await page.getByText("Genius · Not connected").waitFor();
  await change(page, { track });
  await button(page, "Settings").click();
  await button(page, "Connect Genius").waitFor();
  await polls(page);
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "North Loop Gate",
  ]);
  await page.reload();
  await button(page, "Connect Genius").waitFor();
  await polls(page);
  assert.deepEqual(await searches(page), []);
  assert.equal(await page.getByText("Private marker").count(), 0);
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), [
    "liner.guide.seen",
  ]);
});
