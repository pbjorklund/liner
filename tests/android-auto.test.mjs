import assert from "node:assert/strict";
import test from "node:test";
import { saved } from "./context-fixture.mjs";
import {
  button,
  change,
  current,
  next,
  reader,
  searches,
  songs,
  track,
} from "./playing-fixture.mjs";

// The service supplies a sample on the native clock, independent of the
// visibility of the phone's Activity. Only the returned frame goes to the car.
const frame = (page, input = {}) =>
  page.evaluate((data) => window.linerAuto(data), {
    track,
    connected: true,
    access: true,
    ...input,
  });
async function until(page, line, input = {}, note) {
  const handle = await page.waitForFunction(
    ({ data, line, note }) => {
      const value = window.linerAuto(data);
      if (value.line === line && (!note || value.note === note)) return value;
    },
    { data: { track, connected: true, access: true, ...input }, line, note },
  );
  return handle.jsonValue();
}
const open = (t, options) => reader(t, options, "auto.html");
const calls = (page) => page.evaluate(() => window.state.calls);
const shared = (page) => page.evaluate(() => window.state.shared);
const control = (page) =>
  page.getByRole("switch", { name: "Show lyrics on Android Auto" });

async function local(page, text) {
  await page.getByLabel("Open lyrics · LRC or TXT").setInputFiles({
    name: "mine.lrc",
    mimeType: "text/plain",
    buffer: Buffer.from(text),
  });
  await page.waitForFunction(() => !!window.state.shared);
}

test("Android Auto shows just the current line, credit and song, and follows pause, seek and skip", async (t) => {
  const page = await open(t, {
    answers: { "North Loop Half Past Two": [], "Half Past Two": [songs[0]] },
  });
  const value = await until(page, "Marker 4 1", {}, "Note 1");
  assert.deepEqual(value, {
    title: track.title,
    artist: track.artist,
    album: track.album,
    line: "Marker 4 1",
    credit: "Genius · Note 1 · Community",
    note: "Note 1",
    paused: false,
  });
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "Half Past Two",
  ]);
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
  const paused = { track: { ...track, position: 100, playing: false } };
  const stopped = await frame(page, paused);
  assert.equal(stopped.paused, true);
  assert.equal(stopped.line, "Marker 0 1");
  assert.equal(stopped.note, undefined);
  assert.deepEqual(await frame(page, paused), stopped);
  assert.equal(
    (await frame(page, { track: { ...track, positionKnown: false } })).line,
    "Playback position unavailable",
  );
  assert.deepEqual(await frame(page), value);
  assert.equal((await frame(page, { track: next })).note, undefined);
  await until(page, "Marker 0 2", { track: next });
  assert.deepEqual((await calls(page)).sort(), [
    "lyrics",
    "lyrics",
    "notes",
    "notes",
    "search",
    "search",
    "search",
  ]);
  assert.equal(await page.evaluate(() => localStorage.length), 1);
  await saved(page, 0);
});

test("Opening Android Auto never reveals idle history or starts a lookup without access, playback and an account", async (t) => {
  const page = await open(t);
  assert.equal(
    (await frame(page, { access: false })).line,
    "Notification access is off",
  );
  assert.equal((await frame(page, { track: null })).line, "Waiting for music");
  const stopped = { track: { ...track, playing: false } };
  await page.clock.install();
  await frame(page, stopped);
  await page.clock.fastForward(2000);
  assert.deepEqual(await frame(page, stopped), {
    line: "Resume music in your player",
    credit: "",
  });
  assert.equal(
    (await frame(page, { connected: false })).line,
    "Connect Genius in Liner when parked",
  );
  await until(page, "Missing title or artist", {
    track: { ...track, artist: "" },
  });
  assert.deepEqual(await calls(page), []);
  assert.equal((await frame(page, { track: null })).title, undefined);
});

test("The Android Auto switch defaults off, persists, and passes a local file only to its own track", async (t) => {
  const page = await reader(t, { car: true, connected: false });
  await page.getByRole("heading", { name: track.title }).waitFor();
  await page.setViewportSize({ width: 320, height: 680 });
  await button(page, "Settings").click();
  const toggle = control(page);
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await page.getByText("Use an existing token", { exact: true }).focus();
  await page.keyboard.press("Tab");
  assert.ok(
    await toggle.evaluate(
      (el) =>
        el === document.activeElement &&
        el.matches(":focus-visible") &&
        getComputedStyle(el).outlineStyle !== "none",
    ),
  );
  assert.ok((await toggle.boundingBox()).height >= 42);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await change(page, { saveFailed: true });
  await toggle.press("Space");
  await page.getByText(/Could not save the Android Auto setting/).waitFor();
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await change(page, { saveFailed: false });
  await toggle.press("Enter");
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  await page.reload();
  await button(page, "Settings").click();
  assert.equal(await control(page).getAttribute("aria-checked"), "true");
  await button(page, "Settings").click();
  await local(page, "[00:00]Private start\n[00:30]Local cue");
  await current(page).filter({ hasText: "Local cue" }).waitFor();
  const selection = await shared(page);
  assert.equal(
    JSON.stringify(await page.evaluate(() => localStorage)).includes(
      "Local cue",
    ),
    false,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("liner-pause")));
  assert.equal(await shared(page), selection);
  const car = await open(t);
  assert.equal(
    (await frame(car, { selection, connected: false })).line,
    "Local cue",
  );
  assert.equal(
    (await frame(car, { connected: false, track: next })).line,
    "Connect Genius in Liner when parked",
  );
  assert.deepEqual(await calls(car), []);
  assert.equal(
    (await frame(car, { connected: false, selection })).line,
    "Local cue",
  );
  assert.equal((await frame(car, { access: false })).title, undefined);
  assert.equal(
    (await frame(car, { connected: false })).line,
    "Connect Genius in Liner when parked",
  );
  await button(page, "Settings").click();
  await control(page).click();
  await page.waitForFunction(() => window.state.shared === "");
  await page.reload();
  await button(page, "Settings").click();
  assert.equal(await control(page).getAttribute("aria-checked"), "false");
});

test("A phone selection resolves ambiguity; a local file beats LRCLIB and a long note stays short", async (t) => {
  const duplicate = { ...songs[0], id: 11 };
  const hits = [songs[0], duplicate];
  const phone = await reader(t, { car: true, hits });
  const result = phone.getByRole("button", {
    name: "Half Past Two · North Loop",
  });
  await result.nth(1).click();
  await button(phone, "Settings").click();
  await control(phone).click();
  await button(phone, "Settings").click();
  await local(phone, "[00:00]Mine\n[00:40]Platform");
  await phone.waitForFunction(() =>
    JSON.parse(window.state.shared).source.includes("Platform"),
  );
  const selection = await shared(phone);
  assert.equal(JSON.parse(selection).song.id, 11);
  const page = await open(t, {
    hits,
    responses: {
      notes: [
        {
          id: 4,
          body: `Station\n\n${"🚂".repeat(125)}`,
          author: "North",
          fragment: "Platform",
        },
      ],
    },
  });
  await until(page, "Choose a recording on your phone when parked");
  assert.deepEqual(await calls(page), ["search"]);
  assert.equal((await frame(page, { selection })).line, "Platform");
  await page.waitForFunction(
    (track) =>
      !!window.linerAuto({ track, connected: true, access: true }).note,
    track,
  );
  const screen = await frame(page);
  assert.equal(screen.credit, "Genius · Note 1 · North");
  assert.equal(Array.from(screen.note).length, 72);
  assert.match(screen.note, /^Station 🚂+…$/u);
  assert.deepEqual(await calls(page), ["search", "notes"]);
  const disconnected = await frame(page, {
    connected: false,
    accountChanged: true,
    selection: "",
  });
  assert.equal(disconnected.note, undefined);
  assert.equal(disconnected.line, "Connect Genius in Liner when parked");
});

test("Android Auto can read the phone's saved copy offline; clearing songs retires it", async (t) => {
  const page = await reader(t, {
    car: true,
    track: { ...track, album: "Alternate" },
  });
  await current(page).filter({ hasText: "Marker 4 1" }).waitFor();
  await saved(page, 1);
  await page.evaluate(() => {
    sessionStorage.launch = JSON.stringify({ offline: true });
  });
  await page.goto(new URL("auto.html", page.url()).href);
  const input = { track: { ...track, album: "Alternate" } };
  assert.equal((await frame(page, { track: null })).line, "Waiting for music");
  await until(page, "Marker 4 1", input, "Note 1");
  const cleared = await frame(page, { ...input, cleared: true });
  assert.match(cleared.line, /Waiting for the next song/);
  assert.equal(cleared.note, undefined);
  await until(page, "No saved match · Offline", { track: next });
  assert.deepEqual(await calls(page), []);
  await change(page, { offline: false });
  await until(page, "Marker 0 2", { track: next });
  assert.deepEqual(await searches(page), ["North Loop Gate"]);
});

test("Clearing saved songs on the phone removes both parts from an open car reader and a new one", async (t) => {
  const input = { track: { ...track, album: "Alternate" } };
  const phone = await reader(t, { car: true, ...input });
  await current(phone).filter({ hasText: "Marker 4 1" }).waitFor();
  await saved(phone, 1);
  await button(phone, "Settings").click();
  await control(phone).click();
  const page = await phone.context().newPage();
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "onLine", { get: () => false });
    window.requests = [];
    window.LinerAndroid = {
      request(id, action) {
        window.requests.push(action);
        window.linerReply(id, "Offline");
      },
    };
  });
  await page.goto(new URL("auto.html", phone.url()).href);
  await until(page, "Marker 4 1", input, "Note 1");
  await button(phone, "Clear saved songs").click();
  await button(phone, "Confirm clear").click();
  await phone.getByText("Saved songs cleared.").waitFor();
  await saved(phone, 0);
  assert.equal(await phone.evaluate(() => window.state.forgotten), true);
  assert.equal(await shared(phone), "");
  const cleared = await until(
    page,
    "Saved data changed · Waiting for the next song",
    input,
  );
  assert.equal(cleared.note, undefined);
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  await page.reload();
  await until(page, "No saved match · Offline", input);
  assert.deepEqual(await page.evaluate(() => window.requests), []);
});

test("A rejected Genius connection is different from an empty search or missing lyrics", async (t) => {
  const page = await open(t, {
    answers: {
      "North Loop Half Past Two":
        "Genius rejected access. Reconnect in Settings.",
    },
    responses: { lyrics: "LRCLIB asked Liner to wait. Try again in 4 s." },
  });
  await until(page, "Reconnect Genius on your phone when parked");
  assert.deepEqual(await searches(page), ["North Loop Half Past Two"]);
  await until(page, "No matching recording", {
    track: { ...track, title: "Missing" },
  });
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "North Loop Missing",
    "Missing",
  ]);
  await until(page, "LRCLIB rate limit · Try later", { track: next });
  assert.equal(
    (await calls(page)).filter((action) => action === "lyrics").length,
    1,
  );
  await change(page, { answers: {}, responses: { lyrics: {} } });
  await until(page, "Lyrics unavailable · Try again later");
});

test("A local file keeps its place through offline recovery and ignores late notes after an account switch", async (t) => {
  const page = await open(t, { offline: true, hold: "notes" });
  const key = JSON.stringify([
    track.player,
    track.id,
    track.artist,
    track.title,
    track.album,
  ]);
  const selection = JSON.stringify({
    key,
    source: "[00:30]Marker 4",
    song: songs[0],
  });
  await page.clock.install();
  assert.equal((await frame(page, { selection })).line, "Marker 4");
  await page.clock.fastForward(1000);
  assert.equal((await frame(page)).line, "Marker 4");
  assert.deepEqual(await calls(page), []);
  await change(page, { offline: false });
  await page.waitForFunction((track) => {
    window.linerAuto({ track, connected: true, access: true });
    return window.state.held.length === 1;
  }, track);
  assert.equal(
    (await frame(page, { accountChanged: true, selection: "" })).note,
    undefined,
  );
  await page.evaluate(() => window.state.held.shift()());
  await page.clock.fastForward(2000);
  const screen = await frame(page);
  assert.match(screen.line, /Waiting for the next song/);
  assert.equal(screen.note, undefined);
  assert.deepEqual(await calls(page), ["notes"]);
});

test("An old search cannot replace the next song or make more requests after a rate limit", async (t) => {
  const page = await open(t, {
    hold: "search",
    answers: {
      "North Loop Half Past Two": [],
      "North Loop Gate": "Genius returned HTTP 429.",
    },
  });
  await page.waitForFunction((track) => {
    window.linerAuto({ track, connected: true, access: true });
    return window.state.held.length === 1;
  }, track);
  await change(page, { hold: null });
  await until(page, "Genius rate limit · Try later", { track: next });
  await page.evaluate(() => window.state.held.shift()());
  const screen = await frame(page, { track: next });
  assert.equal(screen.title, next.title);
  assert.equal(screen.line, "Genius rate limit · Try later");
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "North Loop Gate",
  ]);
  assert.deepEqual(await calls(page), ["search", "search"]);
});
