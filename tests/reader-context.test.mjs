import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";
import { desktopContext, saved } from "./context-fixture.mjs";

async function open(t, rejectTracks = false) {
  const server = await readerServer(t, true);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 375, height: 720 },
    reducedMotion: "reduce",
  });
  const base = server.resolvedUrls.local[0];
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    if (route.request().url().startsWith(base)) return route.continue();
    errors.push(route.request().resourceType());
    return route.abort();
  });
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript((rejectTracks) => {
    if (rejectTracks) sessionStorage.reject = "tracks";
    localStorage.setItem("liner.guide.seen", "1");
    const songs = ["Gate", "Platform", "Exit"].map((title, i) => ({
      id: i + 1,
      artist: "North Loop",
      title,
      url: "https://genius.com/songs/" + (i + 1),
    }));
    const album = "Night Service";
    window.index = Number(sessionStorage.index ?? 1);
    window.calls = [];
    Object.defineProperty(navigator, "onLine", {
      get: () => !sessionStorage.offline,
    });
    function local(action) {
      switch (action) {
        case "now_playing_enabled":
          return true;
        case "now_playing":
          return {
            ...songs[window.index],
            id: "private-session",
            app: "Player",
            album,
            position: 300,
            playing: true,
            duration: 91000,
          };
        case "sign_in_ready":
          return false;
        case "connected":
          return !sessionStorage.disconnected;
        case "save":
          sessionStorage.disconnected = "yes";
          return false;
        default:
          return undefined;
      }
    }
    function result(action, value) {
      switch (action) {
        case "search":
          return songs;
        case "song":
        case "prefetch_song":
          return {
            albumId: 8,
            albumName: album,
            description: "Summary " + value,
          };
        case "album":
          return { name: album, description: "Fictional sleeve notes" };
        case "tracks":
          return sessionStorage.short ? [songs[1]] : [...songs, songs[0]];
        case "notes":
        case "prefetch_notes":
          return [
            {
              id: Number(value),
              fragment: "Opening",
              body: "Comment " + value,
            },
          ];
        case "lyrics":
          return {
            id: Number(window.index) + 1,
            syncedLyrics: "[00:00]Opening\nContinuation\n[00:18]Closing",
          };
        default:
          throw Error("Unexpected request: " + action);
      }
    }
    window.LinerAndroid = {
      request(id, action, value) {
        const reply = (payload) =>
          queueMicrotask(() => window.linerReply(id, payload));
        const item = local(action);
        if (item !== undefined) return reply(item);
        window.calls.push([action, value]);
        if (!navigator.onLine) return reply("Offline");
        if (sessionStorage.hold === action) {
          window.late = reply;
          return;
        }
        if (sessionStorage.reject === action)
          return reply("Genius returned HTTP 429.");
        reply(result(action, value));
      },
    };
  }, rejectTracks);
  await page.goto(base + "phone.html");
  return page;
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const comment = (page, id) => page.getByText("Comment " + id, { exact: true });

test("Android opens a prefetched album track offline, preserves other tracks after a short response, and clears on disconnect", async (t) => {
  const page = await open(t);
  await comment(page, 2).waitFor();
  await saved(page, 3);
  const calls = await page.evaluate(() => window.calls);
  assert.deepEqual(calls.filter(([cmd]) => cmd !== "lyrics").slice(0, 5), [
    ["search", "North Loop Platform"],
    ["notes", "2"],
    ["song", "2"],
    ["album", "8"],
    ["tracks", "8"],
  ]);
  assert.deepEqual(
    calls.filter(([cmd]) => cmd === "prefetch_notes").map(([, id]) => id),
    ["1", "3"],
  );
  assert.ok(!JSON.stringify(calls).includes("private-session"));
  await page.evaluate(() => {
    sessionStorage.short = "yes";
    sessionStorage.hold = "prefetch_notes";
  });
  await page.reload();
  await page.waitForFunction(() => !!window.late);
  await page.evaluate(() => {
    sessionStorage.offline = "yes";
    sessionStorage.index = "2";
  });
  await page.reload();
  await comment(page, 3).waitFor();
  await page.getByText("Summary 3").waitFor();
  await button(page, "About the album").click();
  await page.getByText("Fictional sleeve notes").waitFor();
  await page.keyboard.press("Escape");
  await button(page, "← Search results").click();
  await page.getByRole("searchbox").fill("North Loop");
  await button(page, "Search").click();
  await button(page, "Gate · North Loop").click();
  await comment(page, 1).waitFor();
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await button(page, "Settings").click();
  await button(page, "Disconnect").click();
  await saved(page, 0);
  await page.reload();
  await button(page, "Connect Genius").waitFor();
  assert.equal(await comment(page, 1).count(), 0);
  await saved(page, 0);
});

test("Android reopens a known song before search even when Genius had no track list", async (t) => {
  const page = await open(t, true);
  await saved(page, 2);
  await page.waitForFunction(() =>
    window.calls.some(([cmd]) => cmd === "tracks"),
  );
  await page.evaluate(async () => {
    sessionStorage.hold = "search";
    await new Promise((ok, fail) => {
      const request = indexedDB.open("liner-genius-context");
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const rows = db.transaction("items").objectStore("items").getAllKeys();
        rows.onsuccess = () => {
          db.close();
          const keys = JSON.stringify(rows.result);
          if (keys.includes("private-session") || !keys.includes("recording"))
            fail(Error("Unsafe or missing match key"));
          else ok();
        };
      };
    });
  });
  await page.reload();
  await comment(page, 2).waitFor();
  await page.waitForFunction(() =>
    window.calls.some(([cmd]) => cmd === "notes"),
  );
  assert.ok(
    !(await page.evaluate(() =>
      window.calls.some(([cmd]) => cmd === "search"),
    )),
  );
});

test("a failed album lookup does not erase notes, and switching songs cancels the fill queue", async (t) => {
  const page = await open(t);
  await saved(page, 3);
  await page.evaluate(() => {
    sessionStorage.hold = "notes";
    sessionStorage.reject = "tracks";
  });
  await page.reload();
  await page.waitForFunction(() => !!window.late);
  await comment(page, 2).waitFor();
  await page.evaluate(() => window.late([]));
  await page.waitForFunction(() =>
    window.calls.some(([cmd]) => cmd === "tracks"),
  );
  await comment(page, 2).waitFor();
  await page.evaluate(() => {
    delete sessionStorage.reject;
    sessionStorage.hold = "prefetch_notes";
  });
  await page.reload();
  await page.waitForFunction(() => !!window.late);
  await page.evaluate(() => {
    window.index = 2;
    sessionStorage.reject = "tracks";
  });
  await comment(page, 3).waitFor();
  await page.evaluate(() =>
    window.late([{ id: 88, fragment: "Opening", body: "Late note" }]),
  );
  await page.waitForFunction(
    () => window.calls.filter(([cmd]) => cmd === "tracks").length === 2,
  );
  assert.equal(await page.getByText("Late note").count(), 0);
  assert.equal(
    await page.evaluate(
      () => window.calls.filter(([cmd]) => cmd === "prefetch_notes").length,
    ),
    1,
  );
});

async function standalone(t) {
  const server = await readerServer(t, false);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const base = server.resolvedUrls.local[0];
  const page = await browser.newPage({
    viewport: { width: 720, height: 700 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) =>
    route.request().url().startsWith(base) ? route.continue() : route.abort(),
  );
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(desktopContext);
  await page.goto(base + "reader.html");
  return page;
}
async function select(page, title) {
  await page.getByRole("searchbox").fill(title);
  await button(page, "Search").click();
  await button(page, title + " · North Loop").click();
}

test("standalone keeps a reading anchor during an album refresh and forgets offline search results on request", async (t) => {
  const page = await standalone(t);
  await select(page, "Platform");
  await saved(page, 3);
  await page.evaluate(() => {
    sessionStorage.offline = "yes";
  });
  await page.reload();
  await select(page, "Exit");
  await comment(page, "3/4").waitFor();
  await button(page, "About the album").click();
  await page.getByText("Fictional sleeve notes").waitFor();
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    delete sessionStorage.offline;
    sessionStorage.hold = "notes";
  });
  await page.reload();
  await select(page, "Platform");
  await page.waitForFunction(() => !!window.releaseNotes);
  await page.getByText("Summary 2").waitFor();
  await page.locator(".row").nth(12).waitFor();
  const anchor = page.locator('[data-credit="212"]');
  await anchor.evaluate(async (node) => {
    scrollBy(0, node.getBoundingClientRect().top - innerHeight / 4 + 10);
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
  const before = await anchor.boundingBox();
  await page.evaluate(() => window.releaseNotes(window.rows(2, true)));
  await page.getByText(/Comment 2\/0 Edited/).waitFor();
  assert.ok(Math.abs((await anchor.boundingBox()).y - before.y) < 2);
  await page.waitForFunction(() =>
    window.requests.some(([cmd]) => cmd === "genius_album_tracks"),
  );
  await button(page, "About the album").click();
  await page.getByText("Fictional sleeve notes").waitFor();
  assert.equal(
    await page.evaluate(
      () => window.requests.filter(([, a]) => a?.album && !a?.track).length,
    ),
    2,
  );
  await page.keyboard.press("Escape");
  await button(page, "Settings").click();
  await button(page, "Clear saved songs").click();
  await button(page, "Cancel").click();
  await saved(page, 2);
  await button(page, "Clear saved songs").click();
  await button(page, "Confirm clear").click();
  await page
    .getByRole("status")
    .filter({ hasText: /cleared/i })
    .waitFor();
  await saved(page, 0);
  await page.evaluate(() => {
    sessionStorage.offline = "yes";
  });
  await page.reload();
  await page.getByRole("searchbox").fill("North Loop");
  await button(page, "Search").click();
  await page
    .getByRole("alert")
    .filter({ hasText: /offline/i })
    .waitFor();
  assert.equal(await page.locator(".results button").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.requests), []);
});

test("slow Genius metadata cannot block or repeat a standalone lyrics lookup", async (t) => {
  const page = await standalone(t);
  await page.evaluate(() => {
    sessionStorage.hold = "song";
  });
  await select(page, "Platform");
  await page.locator(".row").nth(1).waitFor();
  await page.evaluate(() => {
    delete sessionStorage.hold;
    window.releaseSong({
      albumId: 8,
      albumName: "Night Service",
      duration: 91000,
    });
  });
  await saved(page, 3);
  const queries = await page.evaluate(() =>
    window.requests.filter(([name]) => name === "lrclib"),
  );
  assert.deepEqual(queries, [
    [
      "lrclib",
      {
        revision: undefined,
        track: {
          artist: "North Loop",
          title: "Platform",
          album: "",
          duration: 0,
        },
      },
    ],
  ]);
});

test("an unavailable album list never schedules requests for a previous list", async (t) => {
  const page = await standalone(t);
  await select(page, "Platform");
  await saved(page, 3);
  await page.evaluate(() => (sessionStorage.noTrackList = "yes"));
  await page.reload();
  await select(page, "Platform");
  await comment(page, "2/0").waitFor();
  await page.waitForFunction(() =>
    window.requests.some(([cmd]) => cmd === "genius_album_tracks"),
  );
  // The fill queue waits 500 ms between songs. Observe past its first turn.
  await page.waitForFunction(() =>
    window.requests.some(([cmd]) => cmd === "lrclib"),
  );
  await page.waitForTimeout(700);
  assert.deepEqual(
    await page.evaluate(() =>
      window.requests
        .filter(
          ([cmd, args]) => cmd === "genius" && (args.song || args.overview),
        )
        .map(([, args]) => args.song ?? args.overview),
    ),
    [2, 2],
  );
  await saved(page, 3);
});

test("offline search preserves version 1 desktop entries for older readers", async (t) => {
  const page = await standalone(t);
  await page.evaluate(async () => {
    sessionStorage.offline = "yes";
    await new Promise((ok, fail) => {
      const request = indexedDB.open("liner-genius-context", 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore("items");
        store.createIndex("saved", "saved");
        const song = {
          id: 37,
          artist: "North Loop",
          title: "Westbound",
          url: "https://genius.com/songs/37",
        };
        store.put(
          {
            data: {
              song,
              notes: [{ id: 20, fragment: "Gate", body: "Existing note" }],
            },
            saved: Date.now(),
          },
          "song:37",
        );
      };
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        request.result.close();
        ok();
      };
    });
  });
  await page.reload();
  await select(page, "Westbound");
  await page.getByText("Existing note").waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        new Promise((ok, fail) => {
          const request = indexedDB.open("liner-genius-context", 1);
          request.onsuccess = () => {
            const db = request.result;
            const row = db
              .transaction("items")
              .objectStore("items")
              .get("song:37");
            row.onsuccess = () => ok(row.result.data.notes[0].body);
            db.close();
          };
          request.onerror = () => fail(request.error);
        }),
    ),
    "Existing note",
  );
  assert.deepEqual(await page.evaluate(() => window.requests), []);
});
