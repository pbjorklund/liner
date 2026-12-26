import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
async function desktop(t, firstRun = false) {
  const server = await readerServer(t, false);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const base = server.resolvedUrls.local[0];
  context.setDefaultTimeout(5800);
  await context.route("**/*", (route) =>
    route.request().url().startsWith(base) ? route.continue() : route.abort(),
  );
  await context.addInitScript((firstRun) => {
    const song = {
      id: 8,
      artist: "North Loop",
      title: "Gate",
      url: "https://genius.com/songs/8",
    };
    const track = {
      ...song,
      id: "song",
      player: "fixture",
      source: "Fixture",
      seekKey: "one",
      position: 1000,
      playing: true,
      album: "Night Service",
      duration: 92000,
    };
    window.lookups = [];
    window.polls = 0;
    window.replies = [];
    window.hold = sessionStorage.hold === "yes";
    const value = (type, response) => {
      window.lookups.push(type);
      if (!window.hold) return response;
      return new Promise((resolve) =>
        window.replies.push(() => resolve(response)),
      );
    };
    function genius(args) {
      if (args.query) return [song];
      if (args.overview) return { description: "Song context" };
      return value("notes", [
        { id: 32, body: "Station note", fragment: "Marker" },
      ]);
    }
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        switch (cmd) {
          case "has_token":
            return !firstRun && !localStorage.disconnected;
          case "set_secret":
            localStorage.disconnected = "yes";
            return;
          case "playback":
            window.polls++;
            return structuredClone(track);
          case "library_folder":
            return firstRun ? "/synthetic" : null;
          case "scan_folder":
            return new Promise((resolve) => {
              window.finishScan = () =>
                resolve({
                  "North Loop - Gate.lrc": ["1", "[00:00]Local marker"],
                });
            });
          case "lrclib":
            return value("lyrics", { id: 14, syncedLyrics: "[00:00]Marker" });
          case "genius":
            return genius(args);
          default:
            return null;
        }
      },
    };
  }, firstRun);
  return async (path = "") => {
    const page = await context.newPage();
    await page.goto(base + path);
    return page;
  };
}

async function counts(page) {
  return page.evaluate(async () => {
    function count(name, store) {
      return new Promise((resolve, reject) => {
        const db = indexedDB.open(name);
        db.onupgradeneeded = () => db.transaction.abort();
        db.onerror = () => reject(db.error);
        db.onsuccess = () => {
          const tx = db.result.transaction(store);
          const query = tx.objectStore(store).count();
          tx.oncomplete = () => resolve(query.result);
          tx.onabort = () => reject(tx.error);
          db.result.close();
        };
      });
    }
    return Promise.all([
      count("liner-genius-context", "items"),
      count("liner-lrclib", "recordings"),
    ]);
  });
}

async function poll(page, n) {
  const start = await page.evaluate(() => window.polls);
  await page.waitForFunction((target) => window.polls >= target, start + n);
}

test("a slow folder scan cannot send a local recording to LRCLIB, including on first run", async (t) => {
  const open = await desktop(t, true);
  const page = await open();
  await page.waitForFunction(() => !!window.finishScan);
  await poll(page, 5);
  assert.deepEqual(await page.evaluate(() => window.lookups), []);
  await button(page, "Skip for now").click();
  await poll(page, 6);
  assert.deepEqual(await page.evaluate(() => window.lookups), []);
  await page.evaluate(() => window.finishScan());
  await button(page, "Local marker").waitFor();
  assert.deepEqual(await page.evaluate(() => window.lookups), []);
});

test("clear in the reader cancels both live refreshes and leaves local files and settings intact", async (t) => {
  const open = await desktop(t);
  const live = await open();
  const note = live.locator(".note").getByText("Station note", { exact: true });
  await note.waitFor();
  await live.evaluate(() => {
    localStorage.setItem('liner:"song":match', "8");
    localStorage.setItem('liner:"other"', "[00:00]Own text");
    localStorage.setItem('liner:"song":offset', "100");
  });
  await poll(live, 2);
  const [context, songs] = await counts(live);
  assert.ok(context >= 2 && songs === 1);
  await live.evaluate(() => {
    sessionStorage.hold = "yes";
  });
  await live.reload();
  await live.waitForFunction(() => window.replies.length === 2);
  await note.waitFor();
  const reader = await open("reader.html");
  await button(reader, "Settings").click();
  await button(reader, "Clear saved songs").click();
  await button(reader, "Confirm clear").click();
  await reader
    .getByRole("status")
    .filter({ hasText: /cleared/i })
    .waitFor();
  await button(live, "Reload this song").waitFor();
  await live.evaluate(() => {
    delete sessionStorage.hold;
    window.hold = false;
    window.replies.splice(0).forEach((fn) => fn());
  });
  await poll(live, 6);
  assert.deepEqual(await counts(live), [0, 0]);
  assert.equal(await live.locator(".line, .note, [aria-busy=true]").count(), 0);
  assert.deepEqual(
    await live.evaluate(() => [
      localStorage.getItem('liner:"song":match'),
      localStorage.getItem('liner:"other"'),
      localStorage.getItem('liner:"song":offset'),
    ]),
    [null, "[00:00]Own text", "100"],
  );
  await button(live, "Reload this song").click();
  await note.waitFor();
  await button(live, "Marker").waitFor();
  await button(reader, "Disconnect").click();
  await reader.getByText("Genius · Not connected").waitFor();
  await note.waitFor({ state: "detached" });
  await poll(live, 3);
  assert.deepEqual(await counts(live), [0, 1]);
  await button(live, "Marker").waitFor();
  await live.reload();
  await button(live, "Marker").waitFor();
  assert.equal(await live.locator(".note").count(), 0);
  assert.deepEqual(await counts(live), [0, 1]);
});
