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
// visibility of the phone's Activity. Android formats the frame as media rows.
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
      const cue = value.lyrics?.[value.current] ?? value.status;
      if (cue === line && (!note || value.note === note)) return value;
    },
    { data: { track, connected: true, access: true, ...input }, line, note },
  );
  return handle.jsonValue();
}
const open = (t, options) => reader(t, options, "auto.html");
const calls = (page) => page.evaluate(() => window.state.calls);
const shared = (page) => page.evaluate(() => window.state.shared);
const markers = (song, ...lines) => lines.map((n) => `Marker ${n} ${song}`);
const key = JSON.stringify([
  track.player,
  track.id,
  track.artist,
  track.title,
  track.album,
]);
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

test("Android Auto follows the current line and its note within a four-line window", async (t) => {
  const page = await open(t, {
    answers: { "North Loop Half Past Two": [], "Half Past Two": [songs[0]] },
  });
  const value = await until(page, "Marker 4 1", {}, "Note 1");
  assert.deepEqual(value, {
    title: track.title,
    artist: track.artist,
    album: track.album,
    lyrics: ["Marker 3 1", "Marker 4 1", "Marker 5 1", "Marker 6 1"],
    current: 1,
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
  const at = (position) => frame(page, { track: { ...track, position } });
  const earlier = await at(39999);
  assert.deepEqual(earlier.lyrics, markers(1, 2, 3, 4, 5));
  assert.equal(
    earlier.note,
    undefined,
    "An upcoming lyric must not own the live note",
  );
  assert.deepEqual(await at(40000), value);
  const end = await at(90000);
  assert.deepEqual(end.lyrics, markers(1, 6, 7, 8, 9));
  assert.equal(end.current, 3);
  assert.equal(end.note, undefined);
  const paused = { track: { ...track, position: 100, playing: false } };
  const stopped = await frame(page, paused);
  assert.equal(stopped.paused, true);
  assert.deepEqual(stopped.lyrics, markers(1, 0, 1, 2, 3));
  assert.equal(stopped.current, 0);
  assert.equal(stopped.note, undefined);
  assert.deepEqual(await frame(page, paused), stopped);
  const unknown = await frame(page, {
    track: { ...track, positionKnown: false },
  });
  assert.equal(unknown.status, "Playback position unavailable");
  assert.equal(unknown.lyrics, undefined);
  assert.deepEqual(await frame(page), value);
  const skipping = await frame(page, { track: next });
  assert.equal(skipping.note, undefined);
  assert.equal(skipping.lyrics, undefined);
  const other = await until(page, "Marker 0 2", { track: next });
  assert.deepEqual(other.lyrics, markers(2, 0, 1, 2, 3));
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

test("Intros and breaks preview nearby words without marking a future lyric as current", async (t) => {
  const page = await open(t);
  const source =
    "[00:05]First\n[00:10]\n[00:12]\n[00:15]Second\n[00:20]Third\n[00:25]Fourth";
  const at = (position, source) =>
    frame(page, {
      track: { ...track, position },
      connected: false,
      selection: source && JSON.stringify({ key, source }),
    });
  const intro = await at(0, source);
  assert.deepEqual(intro.lyrics, ["♪", "First", "Second", "Third"]);
  assert.equal(intro.current, 0);
  assert.deepEqual((await at(5000)).lyrics, [
    "First",
    "Second",
    "Third",
    "Fourth",
  ]);
  const breakTime = await at(12000);
  assert.deepEqual(breakTime.lyrics, ["First", "♪", "Second", "Third"]);
  assert.equal(breakTime.current, 1);
  assert.equal(breakTime.note, undefined);
  const resumed = await at(15000);
  assert.deepEqual(resumed.lyrics, ["First", "Second", "Third", "Fourth"]);
  assert.equal(resumed.current, 1);
  const repeated = await at(
    20000,
    "[00:05][00:20]Repeat\n[00:10]Middle\n[00:30]End",
  );
  assert.deepEqual(repeated.lyrics, ["Repeat", "Middle", "Repeat", "End"]);
  assert.equal(repeated.current, 2);
  const plain = await at(15000, "No clock\nNo active line");
  assert.equal(plain.status, "No timed lyrics");
  assert.equal(plain.lyrics, undefined);
  assert.deepEqual(await calls(page), []);
});

test("Opening Android Auto never reveals idle history or starts a lookup without access, playback and an account", async (t) => {
  const page = await open(t);
  assert.equal(
    (await frame(page, { access: false })).status,
    "Notification access is off",
  );
  assert.equal(
    (await frame(page, { track: null })).status,
    "Waiting for music",
  );
  const stopped = { track: { ...track, playing: false } };
  await page.clock.install();
  await frame(page, stopped);
  await page.clock.fastForward(2000);
  assert.deepEqual(await frame(page, stopped), {
    status: "Resume music in your player",
    credit: "",
  });
  assert.equal(
    (await frame(page, { connected: false })).status,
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
  const localFrame = await frame(car, { selection, connected: false });
  assert.deepEqual(localFrame.lyrics, ["Private start", "Local cue"]);
  assert.equal(localFrame.current, 1);
  assert.equal(
    (await frame(car, { connected: false, track: next })).status,
    "Connect Genius in Liner when parked",
  );
  assert.deepEqual(await calls(car), []);
  assert.deepEqual(
    await frame(car, { connected: false, selection }),
    localFrame,
  );
  const denied = await frame(car, { access: false });
  assert.equal(denied.title, undefined);
  assert.equal(denied.lyrics, undefined);
  assert.equal(
    (await frame(car, { connected: false })).status,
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
  const chosen = await frame(page, { selection });
  assert.deepEqual(chosen.lyrics, ["Mine", "Platform"]);
  assert.equal(chosen.current, 1);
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
  assert.equal(disconnected.lyrics, undefined);
  assert.equal(disconnected.status, "Connect Genius in Liner when parked");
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
  assert.equal(
    (await frame(page, { track: null })).status,
    "Waiting for music",
  );
  const offline = await until(page, "Marker 4 1", input, "Note 1");
  assert.deepEqual(offline.lyrics, markers(1, 3, 4, 5, 6));
  const studio = { track: { ...input.track, title: "Half Past Two - Studio" } };
  const tagged = await until(page, "Marker 4 1", studio, "Note 1");
  assert.equal(tagged.title, studio.track.title);
  assert.deepEqual(tagged.lyrics, offline.lyrics);
  const catalog = {
    track: {
      ...input.track,
      artist: "North Loop ft. River",
      title: "Half Past Two (2014 Remaster)",
    },
  };
  assert.deepEqual(
    (await until(page, "Marker 4 1", catalog, "Note 1")).lyrics,
    offline.lyrics,
  );
  await until(page, "Marker 4 1", input, "Note 1");
  const cleared = await frame(page, { ...input, cleared: true });
  assert.match(cleared.status, /Waiting for the next song/);
  assert.equal(cleared.lyrics, undefined);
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
  assert.equal(cleared.lyrics, undefined);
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
  const selection = JSON.stringify({
    key,
    source: "[00:30]Marker 4",
    song: songs[0],
  });
  await page.clock.install();
  const first = await frame(page, { selection });
  assert.deepEqual(first.lyrics, ["Marker 4"]);
  assert.equal(first.current, 0);
  await page.clock.fastForward(1000);
  assert.deepEqual(await frame(page), first);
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
  assert.match(screen.status, /Waiting for the next song/);
  assert.equal(screen.lyrics, undefined);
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
  assert.equal(screen.status, "Genius rate limit · Try later");
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "North Loop Gate",
  ]);
  assert.deepEqual(await calls(page), ["search", "search"]);
});
