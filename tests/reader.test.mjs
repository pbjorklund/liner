import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { parseLrc, align, autoMatch } from "../src/timing.ts";
test("offsets, repeated stamps, split passages and word boundaries", () => {
  const lines = parseLrc(
    "[offset:+50]\n[00:02.30][00:01.20]One!\n[00:03]two\n[00:04]stone",
  );
  assert.deepEqual(
    lines.map((l) => l.at),
    [1150, 2250, 2950, 3950],
  );
  assert.deepEqual(
    align(lines, [{ fragment: "one" }, { fragment: "One, two" }]).map(
      (a) => a.length,
    ),
    [1, 2, 1, 0],
  );
  const a = { title: "One", artist: "Test" };
  assert.equal(autoMatch(a, [a, a]), undefined);
  assert.equal(autoMatch(a, [a]), a);
  assert.equal(autoMatch({ ...a, title: "One (feat. Guest)" }, [a]), a);
});
test("SONE → Genius match, follow, seek, pin, open and switch tracks", async (t) => {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 980, height: 750 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  page.on("pageerror", (err) => console.error(err));
  await page.context().addInitScript(() => {
    window.track = {
      title: "Test",
      artist: "Fixture",
      album: "A",
      position: 1050,
      duration: 9000,
      playing: true,
      id: "1",
    };
    function titleBar(mode) {
      if (mode) localStorage.setItem("test-bar", mode);
      return localStorage.getItem("test-bar") ?? "auto";
    }
    function genius(args) {
      if (window.extraNotes && args.song)
        return [
          { id: 11, fragment: "Third marker", body: "Future note" },
          {
            id: 10,
            fragment: "Second marker continued",
            body: "Next note",
            url: "https://genius.com/10",
          },
          { id: 9, fragment: "First marker", body: "First note" },
          { id: 13, fragment: "unmatched", body: "Unmatched note" },
        ];
      if (args.overview)
        return {
          description: "Song overview text",
          albumId: 8,
          albumName: "A",
        };
      if (args.album === 8) return { description: "Album overview text" };
      return args.query
        ? [
            {
              id: 7,
              title: "Test",
              artist: "Fixture",
              url: "https://genius.com/test",
            },
          ]
        : [
            { id: 9, fragment: "first marker", body: "First note" },
            { id: 10, fragment: "second", body: "Next note" },
          ];
    }
    window.seeks = [];
    function scan(args) {
      return window.removed
        ? {}
        : {
            "Fixture - Added.lrc": [
              "v1",
              args.known["Fixture - Added.lrc"]
                ? null
                : "[00:00]Connected line",
            ],
          };
    }
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        switch (cmd) {
          case "library_folder":
            return args.action === "choose" ? "/fixture" : null;
          case "scan_folder":
            return scan(args);
          case "seek":
            window.seeks.push(args);
            if (window.rejectSeek)
              throw Error("SONE cannot seek in this track.");
            window.track.position = args.positionMs;
            return;
          case "set_secret":
            if (window.locked) throw Error("Unlock your login keyring");
            window.saved = args.value;
            return;
          case "lrclib":
            // "Added" has no lyrics anywhere, so it exercises the empty state.
            return window.noLyrics || args.track.title === "Added"
              ? null
              : { syncedLyrics: "[00:00]Auto line" };
          case "playback":
            return structuredClone(window.track);
          case "has_token":
            return true;
          case "open_genius":
            window.opened = args.url;
            return;
          case "genius":
            return genius(args);
          case "title_bar":
            return titleBar(args.mode);
        }
      },
    };
  });
  const handsFree = await page.context().newPage();
  await handsFree.setViewportSize({ width: 1080, height: 840 });
  await handsFree.addInitScript(() => {
    window.extraNotes = true;
    localStorage.setItem(
      'liner:"1"',
      "[00:01]First marker\n[00:03]Second marker\n[00:04]Continued\n[00:05]Gap\n[00:06]Third marker\n[00:07]Fourth marker\n[00:08]Fifth marker\n[00:09]End",
    );
  });
  await handsFree.goto(server.resolvedUrls.local[0]);
  const pane = handsFree.getByRole("complementary");
  await pane.getByText("First note").waitFor({ timeout: 4500 });
  await handsFree
    .locator(".track-header")
    .getByText("Song overview text")
    .waitFor();
  assert.equal(await handsFree.getByRole("dialog").count(), 0);
  assert.equal(await handsFree.locator(".dropdown").isVisible(), false);
  assert.deepEqual(await pane.locator(".body").allTextContents(), [
    "First note",
    "Next note",
    "Future note",
  ]);
  assert.equal(await pane.locator(".summary").count(), 0);
  assert.equal(
    await pane
      .locator("article")
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgba(0, 0, 0, 0)",
  );
  const activeNote = pane.locator("article[aria-current]");
  async function checkCenter() {
    await handsFree.waitForFunction(
      () => {
        const lines = document.querySelector(".lines"),
          row = lines.querySelector(".row.live");
        const note = document.querySelector(".note[aria-current] header");
        if (!row || !note) return false;
        const rect = row.getBoundingClientRect(),
          heading = note.getBoundingClientRect();
        const y = rect.top + rect.height / 2;
        const delta = heading.top + heading.height / 2 - y;
        const atTop = document.querySelector(".insights").scrollTop === 0;
        return (
          Math.abs(
            y -
              (lines.getBoundingClientRect().top +
                Math.min(
                  row.offsetTop + rect.height / 2,
                  lines.clientHeight / 4,
                )),
          ) < 2 &&
          (Math.abs(delta) < 2 || (delta < 0 && atTop)) &&
          document.querySelector(".footnote-link path")?.hasAttribute("d")
        );
      },
      null,
      { timeout: 3000 },
    );
  }
  await checkCenter();
  assert.equal(
    await handsFree.getByRole("button", { name: /Genius/ }).count(),
    1,
  );
  await handsFree.locator(".mast .genius-link").click();
  assert.equal(
    await handsFree.evaluate(() => window.opened),
    "https://genius.com/test",
  );
  assert.equal(await pane.getByText("Unmatched note").count(), 0);
  assert.equal(await pane.locator(".pinned").count(), 0);
  await handsFree.locator(".lines").focus();
  await handsFree.keyboard.press("End");
  await handsFree.waitForFunction(() => {
    const box = document.querySelector(".lines");
    return box.scrollHeight - box.clientHeight - box.scrollTop < 1;
  });
  await pane.getByText("Next note").click();
  await handsFree.getByText("Pinned at 0:03").waitFor();
  assert.equal(await handsFree.locator(".row.pinned").count(), 2);
  await handsFree.waitForFunction(
    () => document.querySelector(".lines").scrollTop === 0,
  );
  assert.deepEqual(await handsFree.evaluate(() => window.seeks), []);
  await handsFree.getByText("Resume live").click();
  await handsFree.evaluate(() => {
    window.track.playing = false;
    window.track.position = 3200;
  });
  await activeNote.getByText("Next note").waitFor();
  await checkCenter();
  const passage = handsFree.getByRole("button", {
    name: "Footnote 2",
    exact: true,
  });
  async function checkPassage() {
    assert.equal(await passage.count(), 1);
    const first = await handsFree.locator('[data-line="1"]').boundingBox();
    const last = await handsFree.locator('[data-line="2"]').boundingBox();
    const mark = await passage.boundingBox();
    assert.ok(
      Math.abs(
        (first.y + last.y + last.height) / 2 - (mark.y + mark.height / 2),
      ) < 1,
    );
    assert.equal(await handsFree.locator(".row.linked").count(), 2);
  }
  await checkPassage();
  assert.equal(await activeNote.locator(".reference").innerText(), "2");
  await handsFree.evaluate(() => (window.track.position = 4100));
  await handsFree.locator(".live").getByText("Continued").waitFor();
  await checkCenter();
  await checkPassage();
  await passage.click();
  await handsFree.getByText("Pinned at 0:03").waitFor();
  assert.equal(await handsFree.locator(".row.pinned").count(), 2);
  assert.deepEqual(await handsFree.evaluate(() => window.seeks), []);
  await handsFree.getByText("Continued", { exact: true }).click();
  await handsFree.locator(".row.pinned").first().waitFor({ state: "detached" });
  assert.equal(
    await handsFree.evaluate(() => window.seeks.at(-1).positionMs),
    4000,
  );
  await pane.focus();
  await handsFree.keyboard.press("End");
  await handsFree.getByText("Resume live").waitFor();
  await handsFree.waitForFunction(() => {
    const el = document.querySelector(".insights");
    return Math.abs(el.scrollHeight - el.scrollTop - el.clientHeight) < 0.5;
  });
  const held = await pane.evaluate((el) => el.scrollTop);
  await handsFree.evaluate(() => (window.track.position = 6100));
  await activeNote.getByText("Future note").waitFor();
  assert.equal(await pane.evaluate((el) => el.scrollTop), held);
  await handsFree.getByText("Resume live").click();
  await checkCenter();
  await handsFree.evaluate(() => (window.track.position = 5100));
  await handsFree.locator(".live").getByText("Gap").waitFor();
  assert.equal(await activeNote.count(), 0);
  assert.equal(await pane.locator("article").count(), 3);
  await handsFree.evaluate(() => (window.track.position = 1050));
  await activeNote.getByText("First note").waitFor();
  await checkCenter();
  const album = handsFree.getByRole("button", { name: "About the album" });
  await album.click();
  await handsFree
    .getByRole("dialog")
    .getByText("Album overview text")
    .waitFor();
  await handsFree.keyboard.press("Escape");
  await handsFree.getByRole("dialog").waitFor({ state: "hidden" });
  await handsFree.setViewportSize({ width: 390, height: 540 });
  await handsFree.locator(".continuous").waitFor();
  assert.equal(await pane.count(), 0);
  assert.equal(await handsFree.locator(".inline-note[open]").count(), 3);
  await handsFree
    .locator('[data-line="2"] + details')
    .getByText("Next note")
    .waitFor();
  await handsFree.locator(".inline-note summary").first().click();
  assert.equal(await handsFree.locator(".inline-note[open]").count(), 2);
  await handsFree.getByText("Collapse all").click();
  assert.equal(await handsFree.locator(".inline-note[open]").count(), 0);
  await handsFree.getByText("Expand all").click();
  assert.equal(await handsFree.locator(".inline-note[open]").count(), 3);
  await handsFree.evaluate(() =>
    window.scrollTo(0, document.body.scrollHeight),
  );
  assert.ok(
    await handsFree
      .locator(".track-header")
      .evaluate((el) => el.getBoundingClientRect().bottom <= 0),
  );
  await handsFree.evaluate(() => localStorage.removeItem('liner:"1"'));
  await handsFree.close();
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator(".line", { hasText: "Auto line" }).waitFor();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const bar = page.getByRole("combobox", { name: "Title bar" });
  assert.equal(await bar.inputValue(), "auto");
  await bar.selectOption("borderless");
  await page.getByText("Use an existing token").click();
  await page.evaluate(() => (window.locked = true));
  await page.locator('input[name="token"]').fill("fixture-token");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: "Unlock your login keyring" })
    .waitFor();
  await page.evaluate(() => (window.locked = false));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  assert.equal(await page.evaluate(() => window.saved), "fixture-token");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const options = page.locator(".options summary");
  await options.click();
  await page.locator("input[type=file]").setInputFiles({
    name: "fixture.lrc",
    mimeType: "text/plain",
    buffer: Buffer.from("[00:01]First marker\n[00:03]Second marker"),
  });
  const note = (text) =>
    page.locator(".note[aria-current]", { hasText: text }).waitFor();
  await note("First note");
  const rail = page.getByRole("complementary");
  await page.keyboard.press("Escape");
  await page.locator(".track-header").getByText("Song overview text").waitFor();
  await page.getByRole("button", { name: "About the album" }).click();
  await page.getByRole("dialog").getByText("Album overview text").waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.setViewportSize({ width: 1080, height: 840 });
  const activeLine = page.locator(".row.live .line");
  assert.ok(
    (await rail.boundingBox()).x >
      (await activeLine.boundingBox()).x +
        (await activeLine.boundingBox()).width,
  );
  await page.evaluate(() => (window.track.position = 3200));
  await note("Next note");
  await activeLine.filter({ hasText: "Second marker" }).waitFor();
  assert.equal(await rail.locator("article").count(), 2);
  await rail
    .locator("article:not([aria-current])")
    .getByText("First note")
    .waitFor();
  await page.getByRole("button", { name: "Footnote 1", exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.seeks), []);
  await page.getByText("Pinned at 0:01").waitFor();
  await rail.locator(".note.pinned").getByText("First note").waitFor();
  await note("Next note");
  assert.equal(await rail.locator(".note.pinned .reference").innerText(), "1");
  assert.equal(
    await rail.locator("article[aria-current] .reference").innerText(),
    "2",
  );
  await page
    .locator(".footnote-link[data-pinned=true] path[d]")
    .waitFor({ state: "attached" });
  assert.notEqual(
    await rail
      .locator(".pin-label")
      .evaluate((el) => getComputedStyle(el).color),
    await rail
      .locator(".live-label")
      .evaluate((el) => getComputedStyle(el).color),
  );
  await page.evaluate(() => (window.track.position = 1050));
  await note("First note");
  await rail.locator(".note.pinned .live-label").waitFor();
  await page.evaluate(() => (window.track.position = 3200));
  await note("Next note");
  await page.getByText("Resume live").click();
  assert.equal(await page.locator(".pinned").count(), 0);
  await note("Next note");
  await page.getByText("First marker").click();
  await note("First note");
  assert.deepEqual(await page.evaluate(() => window.seeks), [
    { player: null, trackId: "1", positionMs: 1000 },
  ]);
  assert.equal(await page.locator(".pinned").count(), 0);
  await options.click();
  await page.getByRole("button", { name: /All notes/ }).click();
  assert.deepEqual(await page.locator(".notes .reference").allTextContents(), [
    "1",
    "2",
  ]);
  await options.click();
  await page.getByRole("button", { name: "Live lines" }).click();
  await page.getByRole("button", { name: "Genius", exact: true }).click();
  assert.equal(
    await page.evaluate(() => window.opened),
    "https://genius.com/test",
  );
  const folder = await mkdtemp(join(tmpdir(), "liner-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(
    join(folder, "Fixture - New song.lrc"),
    "[00:01.00]Library A\n[00:01.15]Library B",
  );
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  assert.equal(await bar.inputValue(), "borderless");
  await bar.selectOption("system");
  await page.locator("input[webkitdirectory]").setInputFiles(folder);
  await page.getByText("Synced library · 1 files").waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() => {
    window.track.playing = false;
    window.track.position = 1100;
    window.track.id = "2";
    window.track.title = "New song";
  });
  await page.getByRole("heading", { level: 1, name: "New song" }).waitFor();
  assert.equal(await page.locator("article").count(), 0);
  assert.equal(await page.getByText("Album overview text").count(), 0);
  const current = page.locator(".line[aria-current=true]");
  await current.filter({ hasText: "Library A" }).waitFor();
  await options.click();
  await page.getByText("Earlier", { exact: true }).click();
  await page.keyboard.press("Escape");
  await current.filter({ hasText: "Library B" }).waitFor();
  await page.getByText("Library A", { exact: true }).click();
  await current.filter({ hasText: "Library A" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.seeks.at(-1)), {
    player: null,
    trackId: "2",
    positionMs: 900,
  });
  assert.equal(await page.evaluate(() => window.track.playing), false);
  await page.evaluate(() => (window.rejectSeek = true));
  await page.getByText("Library B", { exact: true }).click();
  await page.getByText("SONE cannot seek in this track.").waitFor();
  await page.reload();
  await current.filter({ hasText: "First marker" }).waitFor();
  await page.evaluate(() => {
    window.track = {
      ...window.track,
      id: "2",
      title: "New song",
      playing: false,
      position: 1100,
    };
  });
  await current.filter({ hasText: "Library B" }).waitFor();
  await options.click();
  await page.getByText("Reset", { exact: true }).click();
  await current.filter({ hasText: "Library A" }).waitFor();
  await page.evaluate(() => (window.track.playing = true));
  await current.filter({ hasText: "Library B" }).waitFor();
  await page.evaluate(() => {
    window.track.id = "1";
    window.track.title = "Test";
  });
  await note("First note");
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.click();
  await page.getByText("Connect folder", { exact: true }).click();
  await page.getByText("Live folder · 1 timed files").waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() => {
    window.track = { ...window.track, id: "3", title: "Added" };
  });
  await current.filter({ hasText: "Connected line" }).waitFor();
  await settings.click();
  await page.evaluate(() => {
    window.removed = true;
    window.noLyrics = true;
  });
  await page.getByText("Refresh", { exact: true }).click();
  await page.getByText("Live folder · 0 timed files").waitFor();
  assert.equal(await current.count(), 0);
  await page.getByText("Disconnect folder", { exact: true }).click();
  await page.getByText("Connect folder", { exact: true }).waitFor();
  await page.getByText(/No synced lyrics are available/).waitFor();
  await page.getByText("Disconnect", { exact: true }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await options.click();
  await page.getByText("Connect Genius", { exact: true }).first().waitFor();
  assert.equal(await page.evaluate(() => window.saved), "");
});
