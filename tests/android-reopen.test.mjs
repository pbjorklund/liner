import test from "node:test";
import assert from "node:assert/strict";
import { saved } from "./context-fixture.mjs";
import {
  track,
  next,
  songs,
  reader,
  button,
  summary,
  current,
  searches,
  change,
  polls,
} from "./playing-fixture.mjs";

async function reopen(page, launch = {}) {
  await page.evaluate((settings) => {
    sessionStorage.launch = JSON.stringify(settings);
  }, launch);
  await page.reload();
}

async function select(page, song) {
  const search = page.getByRole("searchbox");
  await search.fill(song.title);
  await search.press("Enter");
  await button(page, `${song.title} · ${song.artist}`).click();
}

async function stored(page, id) {
  await page.waitForFunction(async (id) => {
    async function read(name, table, key) {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onupgradeneeded = () => request.transaction.abort();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const store = db.transaction(table).objectStore(table);
          const item = key ? store.get(key) : store.getAllKeys();
          item.onsuccess = () => resolve(item.result);
          item.onerror = () => reject(item.error);
          db.close();
        };
      });
    }
    const bookmark = await read("liner-genius-context", "items", "reader");
    const lyrics = await read("liner-lrclib", "recordings");
    return (
      bookmark?.data === id && lyrics.some((key) => JSON.parse(key)[1] === id)
    );
  }, id);
}

async function savedPage(page, id) {
  await summary(page, id).waitFor();
  await page.getByText(`Marker 4 ${id}`, { exact: true }).waitFor();
  await page.getByText(`Note ${id}`, { exact: true }).waitFor();
  await button(page, "Refresh song").waitFor();
  assert.equal(await current(page).count(), 0);
}

async function noRequests(page) {
  const calls = await page.evaluate(() =>
    window.state.calls.filter(
      (action) =>
        ![
          "connected",
          "sign_in_ready",
          "now_playing_enabled",
          "now_playing",
        ].includes(action),
    ),
  );
  assert.deepEqual(calls, []);
}

test("Android restores the last page locally, even with no session or an unrelated paused song", async (t) => {
  const page = await reader(t, { track: null });
  const art = "https://images.genius.com/fixture.jpg";
  await page.route(art, (route) => route.abort());
  await change(page, { cover: art });
  await select(page, songs[0]);
  await page.getByText("Marker 4 1", { exact: true }).waitFor();
  await saved(page, 1);
  await stored(page, 1);
  await page.unroute(art);

  await reopen(page);
  await savedPage(page, 1);
  await button(page, "Settings").click();
  await page.getByText("Genius · Connected").waitFor();
  await button(page, "Settings").click();
  await polls(page, 3);
  await noRequests(page);
  await reopen(page, { track: { ...next, playing: false }, offline: true });
  await savedPage(page, 1);
  await button(page, "Refresh song").click();
  await page
    .getByText("You are offline. Connect to refresh this song.")
    .waitFor();
  await savedPage(page, 1);
  await noRequests(page);
  await button(page, "← Search results").click();
  await button(page, "Follow this song").waitFor();
  await change(page, {}, "liner-resume");
  await polls(page);
  assert.equal(await page.locator(".summary").count(), 0);
  await noRequests(page);

  await reopen(page, { track: { ...track, playing: false } });
  await savedPage(page, 1);
  await noRequests(page);
  await page.getByLabel("Open lyrics · LRC or TXT").setInputFiles({
    name: "mine.lrc",
    mimeType: "text/plain",
    buffer: Buffer.from("[00:02]Local opening\n[00:30]Local passage"),
  });
  await page.getByText("Local passage").waitFor();
  await page.route(art, (route) => route.abort());
  await change(page, { track });
  await current(page).filter({ hasText: "Local passage" }).waitFor();
  await change(page, { track: next });
  await current(page).filter({ hasText: "Marker 0 2" }).waitFor();
  assert.deepEqual(await searches(page), ["North Loop Gate"]);
  assert.deepEqual(
    await page.evaluate(() => window.state.lyrics.map((r) => r.track.title)),
    [next.title],
  );
});

test("An active song takes priority, and choosing an older saved song offline updates the bookmark", async (t) => {
  const page = await reader(t, { track: null });
  await select(page, songs[0]);
  await page.getByText("Marker 4 1", { exact: true }).waitFor();
  await stored(page, 1);
  await reopen(page, { track: next });
  await current(page).filter({ hasText: "Marker 0 2" }).waitFor();
  await stored(page, 2);
  assert.deepEqual(await searches(page), ["North Loop Gate"]);
  assert.equal(await summary(page, 1).count(), 0);
  await reopen(page, { offline: true });
  await savedPage(page, 2);
  await button(page, "← Search results").click();
  await select(page, songs[0]);
  await page.getByText("Marker 4 1", { exact: true }).waitFor();
  await stored(page, 1);
  await noRequests(page);
  await reopen(page, { offline: true });
  await savedPage(page, 1);
  await button(page, "Refresh song").click();
  await page
    .getByText("You are offline. Connect to refresh this song.")
    .waitFor();
  await noRequests(page);
  await change(page, { offline: false });
  await button(page, "Refresh song").press("Enter");
  await page.waitForFunction(() => window.state.lyrics.length === 1);
  assert.deepEqual(await searches(page), []);
  assert.deepEqual(
    await page.evaluate(() =>
      window.state.calls.filter((c) => ["song", "notes"].includes(c)).sort(),
    ),
    ["notes", "song"],
  );
  await button(page, "Settings").click();
  await button(page, "Clear saved songs").click();
  await button(page, "Confirm clear").click();
  await page.getByText("Saved songs cleared.").waitFor();
  await saved(page, 0);
  await reopen(page);
  await page.getByRole("searchbox").waitFor();
  await polls(page);
  assert.equal(await page.locator(".song-heading").count(), 0);
  await noRequests(page);
});

test("Lyrics alone reopen without a request, but disconnect forgets the page", async (t) => {
  const page = await reader(t, {
    track: null,
    responses: {
      notes: "Could not reach Genius.",
      song: "Could not reach Genius.",
    },
  });
  await select(page, songs[0]);
  await page.getByText("Marker 4 1", { exact: true }).waitFor();
  await stored(page, 1);
  await reopen(page);
  await page.getByText("Marker 4 1", { exact: true }).waitFor();
  await page.getByText("No saved annotations for this song.").waitFor();
  await noRequests(page);
  await button(page, "Settings").click();
  await button(page, "Disconnect").click();
  await page.getByText("Genius · Not connected").waitFor();
  await saved(page, 0);
  await reopen(page);
  await button(page, "Settings").click();
  await page.getByText("Genius · Not connected").waitFor();
  assert.equal(await page.locator(".line").count(), 0);
  await noRequests(page);
});

async function editCache(page, edit, arg) {
  await page.evaluate(
    async ({ edit, arg }) => {
      await new Promise((ok, fail) => {
        const request = indexedDB.open("liner-genius-context");
        request.onerror = () => fail(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("items", "readwrite");
          const store = tx.objectStore("items");
          if (edit === "legacy") {
            store.delete("reader");
            store.put(
              { data: { song: arg, albumId: 7 }, saved: Date.now() + 1 },
              "song:2",
            );
          } else {
            const read = store.get("song:1");
            read.onsuccess = () => {
              const row = read.result;
              row.data.notes.push({ id: 8, fragment: "Marker", body: null });
              row.data.summary.date = 2016;
              row.data.summary.albumName = {};
              store.put(row, "song:1");
            };
          }
          tx.oncomplete = () => ok();
          tx.onabort = () => fail(tx.error);
          db.close();
        };
      });
    },
    { edit, arg },
  );
}

test("A damaged note or date cannot break startup or hide valid saved content", async (t) => {
  const page = await reader(t, { track: null });
  await select(page, songs[0]);
  await page.getByText("Marker 4 1", { exact: true }).waitFor();
  await stored(page, 1);
  await editCache(page, "damaged");
  await reopen(page);
  await savedPage(page, 1);
  await noRequests(page);
  await button(page, "Settings").click();
  await button(page, "Clear saved songs").waitFor();
});

test("Android reads a pre-bookmark cache without selecting a background album download", async (t) => {
  const page = await reader(t, { track: null, hold: "lyrics" });
  await select(page, songs[0]);
  await saved(page, 1);
  await page.waitForFunction(() => window.state.held.length === 1);
  await editCache(page, "legacy", songs[1]);
  await reopen(page);
  await summary(page, 1).waitFor();
  await page.getByText("Note 1", { exact: true }).waitFor();
  await page.getByText("No saved lyrics for this song.").waitFor();
  await noRequests(page);
});

test("A saved page with missing lyrics can retry a failed refresh without searching again", async (t) => {
  const page = await reader(t, {
    track: null,
    responses: { lyrics: "Offline" },
  });
  await select(page, songs[0]);
  await saved(page, 1);
  await button(page, "Retry lyrics").waitFor();
  await reopen(page);
  await page.getByText("No saved lyrics for this song.").waitFor();
  await noRequests(page);
  await button(page, "Refresh song").click();
  await button(page, "Retry lyrics").waitFor();
  await change(page, { responses: {} });
  await button(page, "Retry lyrics").click();
  await page.getByText("Marker 4 1", { exact: true }).waitFor();
  await page.getByText("Note 1", { exact: true }).waitFor();
  assert.deepEqual(await searches(page), []);
  assert.equal(
    await page.evaluate(
      () => window.state.calls.filter((action) => action === "lyrics").length,
    ),
    2,
  );
});

test("A missed combined lookup tries the title, checks the artist, and stops on a rate limit", async (t) => {
  const page = await reader(t, {
    answers: {
      "North Loop Half Past Two": [songs[1]],
      "Half Past Two": [{ ...songs[0], artist: "Other", id: 7 }, songs[0]],
      "North Loop Gate": "Genius returned HTTP 429.",
    },
  });
  await current(page).filter({ hasText: "Marker 4 1" }).waitFor();
  await page.getByText("Note 1", { exact: true }).waitFor();
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "Half Past Two",
  ]);
  await change(page, { track: next });
  await page.getByRole("alert").filter({ hasText: "429" }).waitFor();
  await polls(page);
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "Half Past Two",
    "North Loop Gate",
  ]);
  assert.equal(await page.locator(".summary").count(), 0);
});

test("A manual choice cancels fallback searches; ambiguous title results stay selectable", async (t) => {
  const page = await reader(t, {
    hold: "search",
    answers: { "North Loop Half Past Two": [] },
  });
  await page.waitForFunction(() => window.state.held.length === 1);
  await change(page, { hold: null });
  await select(page, songs[2]);
  await summary(page, 3).waitFor();
  await page.evaluate(() => window.state.held.shift()());
  await polls(page);
  assert.deepEqual(await searches(page), [
    "North Loop Half Past Two",
    "Westbound",
  ]);
  await change(page, {
    track: next,
    answers: {
      "North Loop Gate": [],
      Gate: [songs[1], { ...songs[1], id: 10 }],
    },
  });
  const choices = page.getByRole("button", { name: "Gate · North Loop" });
  await choices.nth(1).waitFor();
  assert.equal(await page.locator(".summary").count(), 0);
  await choices.nth(1).click();
  await summary(page, 10).waitFor();
});
