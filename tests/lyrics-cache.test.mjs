import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { readerServer } from "./reader-server.mjs";
import { revised, validators } from "../src/lyricsCache.ts";

const original = {
  id: 12,
  syncedLyrics: "[00:00]Gate\n[00:02]Platform",
  etag: '"v1"',
  modified: "Thu, 01 Jan 2026 10:00:00 GMT",
};

test("refresh rejects mismatched, older, malformed and empty results", () => {
  const saved = revised("key", undefined, original, 1);
  for (const result of [
    null,
    { unchanged: true },
    original,
    { ...original, id: 42, syncedLyrics: "[00:00]Other" },
    {
      ...original,
      modified: "Thu, 01 Jan 2026 08:00:00 GMT",
      syncedLyrics: "[00:00]Older",
    },
  ]) {
    assert.equal(revised("key", saved, result, 2), saved);
  }
  for (const text of [
    "",
    "Untimed",
    "[00:00]",
    "[00:05]bad\0data",
    "[00:01]" + "x".repeat(500001),
  ])
    assert.throws(() =>
      revised("key", saved, { ...original, syncedLyrics: text }, 2),
    );
  assert.equal(
    revised("key", saved, { id: 12, syncedLyrics: "[00:03]New" }, 3).source,
    "[00:03]New",
  );
});

test("refresh keeps complete recordings and accepts corrections without guessing a continuation", () => {
  const update = (saved, syncedLyrics, plainLyrics) =>
    revised("key", saved, { id: 12, syncedLyrics, plainLyrics }, 2);
  const start = original.syncedLyrics;
  const saved = update(undefined, start + "\n[00:06]Exit");
  for (const partial of [
    start,
    "[00:00]Arrival\nPlatform\nExit",
    "[00:00]Revised",
    start + "\nExit",
  ]) {
    assert.equal(update(saved, partial), saved);
  }
  const fixed = start + "\n[00:08]Last stop";
  assert.equal(update(saved, fixed).source, fixed);
  assert.equal(
    update(undefined, start, "Gate\r\nPlatform\n\nExit").source,
    start + "\nExit",
  );
  for (const other of ["Gate\nAnother\nExit", "Gate\nPlatform\n[00:23]Exit"])
    assert.equal(update(undefined, start, other).source, start);
});

test("old caches check the same recording once without validators to recover missing text", () => {
  const legacy = {
    key: "fixture",
    saved: 1,
    source: original.syncedLyrics,
    revision: {
      id: original.id,
      etag: original.etag,
      modified: original.modified,
    },
  };
  assert.deepEqual(validators(legacy), { id: 12 });
  const checked = revised(legacy.key, legacy, original, 2);
  assert.equal(checked.source, legacy.source);
  assert.deepEqual(validators(checked), legacy.revision);
  const complete = revised(
    legacy.key,
    legacy,
    { ...original, plainLyrics: "Gate\nPlatform\nLast stop" },
    3,
  );
  assert.equal(complete.source, original.syncedLyrics + "\nLast stop");
  assert.equal(revised(legacy.key, complete, original, 4), complete);
});

test("upgrade line-only validators once and keep fine timing through a partial refresh", () => {
  const base = revised("fixture", undefined, original, 1);
  const legacy = { ...base, checkedWords: undefined };
  assert.deepEqual(validators(legacy), { id: original.id });
  const fine = { ...original, lyricsfile: "version: '1.0'", hasWordSync: true };
  const row = revised("fixture", legacy, fine, 2);
  assert.equal(row.lyricsfile, fine.lyricsfile);
  assert.deepEqual(validators(row), base.revision);
  assert.equal(
    revised("fixture", row, original, 3).lyricsfile,
    fine.lyricsfile,
  );
  assert.equal(
    revised("fixture", row, { ...original, hasWordSync: false }, 4).lyricsfile,
    undefined,
  );
});

async function stored(page) {
  return page.evaluate(async () => {
    const db = await new Promise((ok, fail) => {
      const req = indexedDB.open("liner-lrclib");
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    try {
      return await new Promise((ok, fail) => {
        const req = db
          .transaction("recordings")
          .objectStore("recordings")
          .getAll();
        req.onsuccess = () => ok(req.result);
        req.onerror = () => fail(req.error);
      });
    } finally {
      db.close();
    }
  });
}

async function waitForSaved(page, source) {
  const deadline = Date.now() + 5000;
  do {
    const row = (await stored(page)).find((r) => r.source === source);
    if (row) return row;
    await page.evaluate(() => new Promise(requestAnimationFrame));
  } while (Date.now() < deadline);
  assert.fail("LRC did not reach device storage");
}

test("Linux reads the device cache on restart and keeps it through failed or late refreshes", async (t) => {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    localStorage.setItem("liner.guide.seen", "1");
    window.track = {
      id: "one",
      artist: "Fixture",
      album: "Demo",
      title: "Stations",
      position: 1000,
      playing: false,
      duration: 190000,
    };
    window.requests = [];
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "playback") return structuredClone(window.track);
        if (cmd === "lrclib")
          return new Promise((resolve, reject) =>
            window.requests.push({ args, resolve, reject }),
          );
        return null;
      },
    };
  });
  const requested = () =>
    page.waitForFunction(() => window.requests.length > 0);
  const send = async (result) =>
    page.evaluate((result) => window.requests.shift().resolve(result), result);
  const line = (text) => page.locator(".line").getByText(text, { exact: true });
  await page.goto(server.resolvedUrls.local[0]);
  await requested();
  await send(original);
  await line("Gate").waitFor();
  const first = await waitForSaved(page, original.syncedLyrics);
  await page.reload();
  await requested();
  await line("Gate").waitFor();
  const args = await page.evaluate(() => window.requests[0].args);
  assert.deepEqual(args.revision, {
    id: 12,
    etag: original.etag,
    modified: original.modified,
  });
  assert.deepEqual(args.track, {
    artist: "Fixture",
    album: "Demo",
    title: "Stations",
    duration: 190000,
  });
  const second = {
    ...original,
    etag: '"v2"',
    syncedLyrics: "[00:00]New gate\n[00:03]New platform",
  };
  await send(second);
  await line("New gate").waitFor();
  const updated = await waitForSaved(page, second.syncedLyrics);
  assert.ok(updated.saved > first.saved);
  for (const response of [
    { unchanged: true },
    second,
    null,
    { id: 12, syncedLyrics: "bad" },
    { id: 12, syncedLyrics: "[00:00]New gate\nNew platform" },
    "offline",
  ]) {
    await page.reload();
    await line("New gate").waitFor();
    await requested();
    if (response === "offline")
      await page.evaluate(() =>
        window.requests.shift().reject(Error("Offline")),
      );
    else await send(response);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.ok(await line("New gate").isVisible());
    assert.deepEqual(await stored(page), [updated]);
  }
  await page.reload();
  await requested();
  await page.evaluate(() => {
    window.track = { ...window.track, id: "two", album: "Another edition" };
  });
  await page.waitForFunction(() => window.requests.length === 2);
  assert.equal(await line("New gate").count(), 0);
  await send({ ...second, syncedLyrics: "[00:00]Late response" });
  await send({ id: 15, syncedLyrics: "[00:00]Other edition" });
  await line("Other edition").waitFor();
  await waitForSaved(page, "[00:00]Other edition");
  assert.equal((await stored(page)).length, 2);
  await page.reload();
  await line("New gate").waitFor();
  await requested();
  await page.getByText("Track options", { exact: true }).click();
  await page
    .locator('input[accept*=".lrc"]')
    .first()
    .setInputFiles({
      name: "own.lrc",
      mimeType: "text/plain",
      buffer: Buffer.from("[00:00]My local file"),
    });
  await line("My local file").waitFor();
  await send({ ...second, syncedLyrics: "[00:00]Must not replace" });
  await page.reload();
  await line("My local file").waitFor();
  assert.equal(
    (await stored(page)).some((r) => r.source.includes("My local file")),
    false,
  );
});

for (const client of ["Android", "standalone desktop"]) {
  test(
    client +
      " downloads on selection, then reopens saved LRC before metadata or network",
    async (t) => {
      const android = client === "Android";
      const server = await readerServer(t, android);
      const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
      });
      t.after(() => browser.close());
      const page = await browser.newPage({
        viewport: { width: 375, height: 720 },
      });
      page.setDefaultTimeout(5000);
      await page.addInitScript((android) => {
        const details = { albumName: "Demo", duration: 190000 };
        const song = {
          id: 1,
          title: "Stations",
          artist: "Fixture",
          url: "https://genius.com/stations",
        };
        window.requests = [];
        function response(action, arg) {
          switch (action) {
            case "connected":
              return true;
            case "search":
              if (sessionStorage.offline) throw Error("No connection");
              return [song];
            case "notes":
              return [
                { id: 1, fragment: "Gate", body: "A note", author: "Reader" },
              ];
            case "song":
              if (!sessionStorage.offline) return details;
              return new Promise(
                (resolve) => (window.releaseDetails = () => resolve(details)),
              );
            case "lyrics":
              return new Promise((resolve) =>
                window.requests.push({ arg, resolve }),
              );
            default:
              throw Error("Unexpected request: " + action);
          }
        }
        function genius(args) {
          if (args.query) return response("search", args);
          return response(args.overview ? "song" : "notes", args);
        }
        if (android)
          window.LinerAndroid = {
            request: async (id, action, arg) => {
              try {
                window.linerReply(
                  id,
                  await response(
                    action,
                    action === "lyrics" ? JSON.parse(arg) : arg,
                  ),
                );
              } catch (e) {
                window.linerReply(id, e.message);
              }
            },
          };
        else
          window.__TAURI_INTERNALS__ = {
            invoke: async (cmd, args) => {
              if (cmd === "has_token") return true;
              if (cmd === "lrclib") return response("lyrics", args);
              if (cmd === "genius") return genius(args);
              throw Error(cmd);
            },
          };
      }, android);
      const select = async (reopening = false) => {
        if (reopening && android) {
          await page.getByText("Gate", { exact: true }).waitFor();
          await page.getByText("A note", { exact: true }).waitFor();
          assert.equal(await page.evaluate(() => window.requests.length), 0);
          await page.getByRole("button", { name: "← Search results" }).click();
        }
        await page.getByRole("searchbox").fill("Stations");
        await page.getByRole("button", { name: "Search", exact: true }).click();
        await page.getByRole("button", { name: "Stations · Fixture" }).click();
      };
      const requested = () =>
        page.waitForFunction(() => window.requests.length > 0);
      await page.goto(
        server.resolvedUrls.local[0] + (android ? "phone.html" : "reader.html"),
      );
      await select();
      await requested();
      assert.deepEqual(
        await page.evaluate(() => window.requests[0].arg.track),
        {
          title: "Stations",
          artist: "Fixture",
          album: "Demo",
          duration: 190000,
        },
      );
      await page.evaluate(
        (row) => window.requests.shift().resolve(row),
        original,
      );
      await page
        .locator('[data-line="0"] + details')
        .getByText("A note")
        .waitFor();
      const saved = await waitForSaved(page, original.syncedLyrics);
      await page.reload();
      await select(true);
      await requested();
      await page.evaluate(() =>
        window.requests
          .shift()
          .resolve({ id: 12, syncedLyrics: "[00:00]Arrival\nPlatform" }),
      );
      await page.evaluate(() => new Promise(requestAnimationFrame));
      assert.deepEqual(await stored(page), [saved]);
      assert.deepEqual(await page.locator(".line").allTextContents(), [
        "Gate",
        "Platform",
      ]);
      await page.evaluate(() => {
        sessionStorage.offline = "yes";
      });
      await page.reload();
      await select(true);
      await page.getByText("Gate", { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.requests.length), 0);
      await page.evaluate(() => window.releaseDetails());
      await requested();
      const payload = await page.evaluate(() => window.requests[0].arg);
      assert.equal(payload.revision.id, 12);
      assert.equal(payload.revision.etag, original.etag);
      assert.ok(!JSON.stringify(payload).includes("Gate"));
      await page.evaluate(() =>
        window.requests
          .shift()
          .resolve({ id: 12, syncedLyrics: "[00:00]Revised" }),
      );
      await page.getByText("Revised", { exact: true }).waitFor();
      await waitForSaved(page, "[00:00]Revised");
      await page.getByLabel("Open lyrics · LRC or TXT").setInputFiles({
        name: "own.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("My personal lines"),
      });
      await page.getByText("My personal lines", { exact: true }).waitFor();
      await page.getByLabel("Replace lyrics").setInputFiles({
        name: "mixed.lrc",
        mimeType: "text/plain",
        buffer: Buffer.from("[00:01]Gate\nPlatform\nExit"),
      });
      await page.getByText("Exit", { exact: true }).waitFor();
      assert.deepEqual(await page.locator(".line").allTextContents(), [
        "Gate",
        "Platform",
        "Exit",
      ]);
      assert.equal(await page.getByText("Revised", { exact: true }).count(), 0);
      assert.equal((await stored(page))[0].source, "[00:00]Revised");
    },
  );
}
