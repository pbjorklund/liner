import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";

test("play mid-album, fill gaps, reopen offline, refresh while browsing and switch tracks", async (t) => {
  const server = await readerServer(t, false);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1050, height: 690 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(7500);
  await page.addInitScript(() => {
    const songs = [1, 2, 3].map((id) => ({
      id,
      title: `Track ${id}`,
      artist: "Fixture",
      url: `https://genius.com/${id}`,
    }));
    const markers = Array.from({ length: 38 }, (_, n) => `Marker ${n}`);
    for (const song of songs)
      localStorage.setItem(
        'liner:"' + song.id + '"',
        markers
          .map((m, i) => `[00:${String(i).padStart(2, "0")}]${m}`)
          .join("\n"),
      );
    window.current = 2;
    window.requests = [];
    window.pending = [];
    window.rows = (id, version) =>
      markers.map((fragment, n) => ({
        id: id * 100 + n,
        fragment,
        body:
          `${id} commentary ${n} ${version}` +
          (version === "new" && n < 12
            ? " Additional context.".repeat(15)
            : ""),
        author: "Editor",
      }));
    Object.defineProperty(navigator, "onLine", {
      get: () => !sessionStorage.offline,
    });
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "has_token") return true;
        if (cmd === "playback")
          return {
            ...songs[window.current - 1],
            id: String(window.current),
            album: "Stations",
            position: 21100,
            duration: 45000,
            playing: false,
          };
        if (cmd === "genius_album_tracks") {
          window.requests.push("tracks");
          return songs;
        }
        if (cmd !== "genius") return null;
        if (args.query) {
          window.requests.push("search");
          return songs;
        }
        if (args.album) {
          window.requests.push("album");
          return { name: "Stations", description: "Album details" };
        }
        if (args.overview) {
          window.requests.push("summary:" + args.overview);
          return {
            albumId: 8,
            albumName: "Stations",
            description: `Summary ${args.overview}`,
          };
        }
        const id = args.song;
        window.requests.push("notes:" + id);
        if (sessionStorage.slow && id === window.current)
          return new Promise((resolve, reject) =>
            window.pending.push({ resolve, reject, id }),
          );
        if (id === 1 && !sessionStorage.repaired)
          throw Error("Temporary failure");
        return window.rows(id, "old");
      },
    };
  });
  const note = (text) =>
    page.locator(".insights").getByText(text, { exact: true });
  const saved = async (id) => {
    const deadline = Date.now() + 6500;
    do {
      const complete = await page.evaluate(async (id) => {
        const db = await new Promise((resolve) => {
          const r = indexedDB.open("liner-genius-context");
          r.onsuccess = () => resolve(r.result);
        });
        try {
          return await new Promise((resolve) => {
            const r = db
              .transaction("items")
              .objectStore("items")
              .get("song:" + id);
            r.onsuccess = () =>
              resolve(
                !!r.result?.data?.notes?.length && !!r.result.data.summary,
              );
          });
        } finally {
          db.close();
        }
      }, id);
      if (complete) return;
      await page.evaluate(() => new Promise(requestAnimationFrame));
    } while (Date.now() < deadline);
    assert.fail("Timed out waiting for stored song " + id);
  };
  await page.goto(server.resolvedUrls.local[0]);
  await note("2 commentary 21 old").waitFor();
  await saved(3);
  const calls = await page.evaluate(() => window.requests);
  assert.deepEqual(calls.slice(0, 5), [
    "search",
    "notes:2",
    "summary:2",
    "album",
    "tracks",
  ]);
  assert.ok(calls.indexOf("notes:1") > calls.indexOf("tracks"));
  assert.equal(calls.filter((s) => s === "notes:2").length, 1);
  await page.evaluate(() => (sessionStorage.offline = "yes"));
  await page.reload();
  await note("2 commentary 21 old").waitFor();
  await page.evaluate(() => (window.current = 3));
  await note("3 commentary 21 old").waitFor();
  await page.getByText("Summary 3").waitFor();
  await page.getByRole("button", { name: "About the album" }).click();
  await page.getByRole("dialog").getByText("Album details").waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  await page.evaluate(() => {
    sessionStorage.removeItem("offline");
    sessionStorage.slow = "yes";
    sessionStorage.repaired = "yes";
  });
  await page.reload();
  await note("2 commentary 21 old").waitFor();
  await page.waitForFunction(() => window.pending.length === 1);
  const pane = page.locator(".insights");
  await pane.focus();
  await page.keyboard.press("Home");
  await page.waitForFunction(
    () => document.querySelector(".insights").scrollTop === 0,
  );
  await page
    .locator('[data-credit="214"]')
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  const top = async () =>
    (await page.locator('[data-credit="214"]').boundingBox()).y;
  const before = await top();
  await page.evaluate(() =>
    window.pending.shift().resolve(window.rows(2, "new")),
  );
  await note("2 commentary 14 new").waitFor();
  assert.ok(
    Math.abs((await top()) - before) < 3,
    "reading position changed on refresh",
  );
  await saved(1);
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((s) => s.startsWith("notes:"))[1],
    ),
    "notes:1",
  );
  await page.evaluate(() => (window.current = 1));
  await note("1 commentary 21 old").waitFor();
  await page.waitForFunction(() => window.pending.length === 1);
  await page.evaluate(() =>
    window.pending.shift().reject(Error("Genius rate limit reached")),
  );
  await note("1 commentary 21 old").waitFor();
  await page.evaluate(() => (window.current = 2));
  await note("2 commentary 21 new").waitFor();
  await page.waitForFunction(() => window.pending.length === 1);
  await page.evaluate(() => (window.current = 3));
  await note("3 commentary 21 old").waitFor();
  await page.waitForFunction(() => window.pending.length === 2);
  await page.evaluate(() =>
    window.pending.shift().resolve(window.rows(2, "late")),
  );
  await page.evaluate(() => window.pending.shift().reject(Error("Offline")));
  await page.getByText("Summary 3").waitFor();
  assert.equal(await note("2 commentary 21 late").count(), 0);
  await page.evaluate(() => (sessionStorage.offline = "yes"));
  await page.reload();
  await note("2 commentary 21 new").waitFor();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByText("Disconnect", { exact: true }).click();
  await page.getByText("Genius · Not connected").waitFor();
  await page.reload();
  await page
    .getByText("No saved notes for this song. You are offline.")
    .waitFor();
  assert.equal(await page.locator(".note").count(), 0);
});
