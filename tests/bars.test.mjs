import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";
import { reader, verse, checkFittedRows } from "./bar-fixture.mjs";
import { join } from "node:path";
function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}
async function menu(page, name) {
  if (!page.url().endsWith("phone.html"))
    await page.getByText("Track options", { exact: true }).click();
  await button(page, name).click();
}
async function capture(page, name) {
  if (process.env.LINER_BARS_SHOTS)
    await page.screenshot({
      path: join(process.env.LINER_BARS_SHOTS, name + ".png"),
      animations: "disabled",
    });
}
for (const kind of ["desktop", "phone"])
  test(
    kind +
      ": bars show only lyrics with stable rhyme colors, keyboard selection and no implicit seeks",
    async (t) => {
      const page = await reader(t, kind);
      await menu(page, "Bars");
      assert.equal(await page.getByRole("dialog").count(), 0);
      const pane = page.getByRole("region", { name: "Lyrics in bars" });
      const glow = pane.getByText("glow", { exact: true }),
        snow = pane.getByText("snow", { exact: true }).first();
      await pane.locator('[data-tone="coral"]').first().waitFor();
      await page.locator('.measure[aria-current][data-bar="3"]').waitFor();
      const tone = await glow.getAttribute("data-tone");
      assert.ok(tone);
      assert.equal(await snow.getAttribute("data-tone"), tone);
      assert.equal(
        await pane.getByText("flow", { exact: true }).getAttribute("data-tone"),
        tone,
      );
      // Even the silent second beat has a cell, with the same dividers as
      // the sounding notes above and below it. No setup dialog or save.
      const columns = await pane.locator(".measure").evaluateAll((rows) =>
        rows.map((row) =>
          [...row.querySelectorAll(".bar-cell")].map((cell) => {
            const box = cell.getBoundingClientRect();
            return [
              box.left,
              box.width,
              getComputedStyle(cell).borderLeftWidth,
            ];
          }),
        ),
      );
      assert.deepEqual(
        columns[0].map((c) => c[2]),
        ["0px", "1px", "1px", "1px"],
      );
      for (const row of columns) assert.deepEqual(row, columns[0]);
      assert.equal(
        await pane.locator('[data-bar="2"] .bar-cell').nth(1).textContent(),
        "",
      );
      assert.ok(await pane.evaluate((el) => el.scrollWidth <= el.clientWidth));
      const boxes = await pane.locator(".measure").allTextContents();
      // The next word is 200 ms into the next bar, not at the LRC line
      // stamp. The tail of each three-syllable word crosses the downbeat.
      const expected = [...verse];
      for (const [i, tail] of [
        [4, "side"],
        [9, "nue"],
      ]) {
        expected[i] = verse[i].slice(0, -tail.length);
        expected[i + 1] = tail + verse[i + 1];
      }
      assert.deepEqual(boxes, expected.slice(0, boxes.length));
      assert.equal(await pane.locator("[title],time,svg").count(), 0);
      await capture(page, kind);
      await glow.click();
      await snow.and(page.locator("[aria-pressed=true]")).waitFor();
      await capture(page, kind + "-selected");
      await page.keyboard.press("ArrowRight");
      assert.equal((await page.locator(":focus").innerText()).trim(), "snow");
      await page.keyboard.press("Escape");
      assert.deepEqual(await page.evaluate(() => window.seeks), []);
      assert.deepEqual(await pane.locator(".measure").allTextContents(), boxes);
      await page.mouse.move(0, 0);
      await pane.click({ position: { x: 4, y: 4 } });
      await page.evaluate(() => {
        window.track.playing = true;
        window.track.position = 6300;
      });
      await pane.locator('[data-bar="4"][aria-current]').waitFor();
      await capture(page, kind + "-playing");
      await page.evaluate(() => {
        const root = document.documentElement;
        root.dataset.theme = "light";
        for (const [name, value] of Object.entries({
          bg: "#faf8f3",
          surface: "#fff",
          fg: "#1e2330",
          "lyric-live": "#986410",
          "lyric-rest": "#535762",
          link: "#005aa0",
        }))
          root.style.setProperty("--" + name, value);
      });
      await capture(page, kind + "-light");
      await menu(page, "Edit bars");
      await capture(page, kind + "-setup");
      await button(page, "Cancel").click();
      await menu(page, kind === "phone" ? "Lyrics" : "Inline");
      await page.locator(".continuous").waitFor();
      await menu(page, "Bars");
      await pane.waitFor();
      if (kind === "desktop") {
        await page.reload();
        await pane.waitFor();
        await menu(page, "Edit bars");
        page.once("dialog", (d) => d.accept());
        await button(page, "Reset track").click();
        await pane.waitFor({ state: "hidden" });
      }
    },
  );

test("Bars opens on the estimated beat, remembers corrections and can return to automatic timing", async (t) => {
  const page = await reader(
    t,
    "desktop",
    [
      "[00:00.250]<00:00.250>One <00:00.850>two <00:01.450>three",
      "[00:02.050]<00:02.050>Four <00:02.650>five <00:03.250>six",
      "[00:03.850]<00:03.850>Seven <00:04.450>eight <00:05.050>nine",
    ].join("\n"),
  );
  await menu(page, "Bars");
  const live = page.locator(".measure[aria-current]");
  const cells = live.locator(".bar-cell");
  await live.filter({ hasText: "Seven" }).waitFor();
  assert.deepEqual(await page.locator(".bar-tempo > *").allTextContents(), [
    "100 BPM",
    "3/4",
    "Estimated",
  ]);
  assert.deepEqual(await cells.allTextContents(), ["Seven ", "eight ", "nine"]);
  assert.equal(await page.getByRole("dialog").count(), 0);
  await menu(page, "Edit bars");
  assert.equal(await page.getByLabel("BPM · quarter").inputValue(), "100");
  assert.equal(
    await page.getByLabel("First downbeat (ms)").inputValue(),
    "250",
  );
  await page
    .getByRole("combobox", { name: "Meter", exact: true })
    .selectOption("4/4");
  await button(page, "Save bars").click();
  await page.reload();
  await cells.nth(3).waitFor();
  await menu(page, "Edit bars");
  await button(page, "Use automatic timing").click();
  await button(page, "Save bars").click();
  await page.reload();
  await live.filter({ hasText: "Seven" }).waitFor();
  assert.equal(await cells.count(), 3);
  assert.deepEqual(await page.evaluate(() => window.seeks), []);
});

test("edit an unmarked word into two hits, cancel, restart, seek and reset", async (t) => {
  const page = await reader(t, "desktop", "[00:02.875]paper\n[00:06]tail");
  await menu(page, "Bars");
  await page.locator(".bar-tempo").waitFor();
  assert.deepEqual(await page.locator(".bar-tempo > *").allTextContents(), [
    "120 BPM",
    "4/4",
    "Default",
  ]);
  await menu(page, "Edit bars");
  await page.getByLabel("First downbeat (ms)").fill("1000");
  await button(page, "Mark hits").click();
  const marking = page.getByRole("navigation", { name: "Mark words" });
  await button(marking, "per").click();
  await page.getByText(/Estimated start:/).waitFor();
  await capture(page, "marking");
  await button(page, "Join previous").click();
  await button(marking, "paper").click();
  await page.getByRole("combobox", { name: "Split" }).selectOption("2");
  await page.getByLabel("Start (ms)").fill("2875");
  await button(page, "Set hit").click();
  await button(page, "Skip").click();
  await page.getByLabel("Start (ms)").fill("3030");
  await button(page, "Set hit").click();
  await button(page, "Seek here").click();
  assert.deepEqual(await page.evaluate(() => window.seeks), [3030]);
  await button(page, "Save bars").click();
  const second = page.locator('[data-bar="2"] .bar-word');
  await second.waitFor();
  assert.equal(await second.innerText(), "per");
  assert.equal(
    await page.locator('[data-bar="1"] .bar-word').innerText(),
    "pa",
  );
  await page.reload();
  await second.waitFor();
  assert.match(await second.getAttribute("aria-label"), /3030 milliseconds/);
  assert.equal(
    await page.locator('[data-bar="2"] .bar-hit').getAttribute("data-timing"),
    "marked",
  );
  await menu(page, "Edit bars");
  await button(page, "Mark hits").click();
  await button(page, "Reset all hits and rhymes").click();
  await button(page, "Cancel").click();
  assert.equal(await second.innerText(), "per");
});

test("pin, late song updates, manual links and per-device clearing leave the original lyric intact", async (t) => {
  const page = await reader(
    t,
    "desktop",
    "[00:00]Cold glow\n[00:02]Zyxx\n[00:04]Vokk",
  );
  await button(page, "Footnote 1").click();
  await menu(page, "Bars");
  await menu(page, "Edit bars");
  await page
    .getByRole("combobox", { name: "Pronunciation" })
    .selectOption("Manual");
  await button(page, "Mark hits").click();
  const passage = page.getByRole("combobox", { name: "Passage" });
  const dialog = page.getByRole("dialog", { name: "Bar settings" });
  await passage.selectOption("1");
  await button(dialog, "Zyxx").click();
  await passage.selectOption("2");
  await button(dialog, "Vokk").click();
  await button(page, "Link selected").click();
  await button(page, "Save bars").click();
  const pair = page.locator('.bar-word[data-tone="coral"]');
  await pair.first().waitFor();
  assert.deepEqual(await pair.allTextContents(), ["Zyxx", "Vokk"]);
  await menu(page, "Two columns");
  await page.locator('.note.pinned[data-credit="1"]').waitFor();
  await menu(page, "Bars");
  await page.reload();
  await pair.first().waitFor();
  await button(page, "Settings").click();
  page.once("dialog", (d) => d.accept());
  await button(page, "Clear bar maps").click();
  await page.getByText("Bar maps cleared.").waitFor();
  await page.reload();
  await button(page, "Footnote 1").waitFor();
  assert.equal(await page.locator(".measure").count(), 0);
  assert.equal(
    await page.evaluate(() =>
      Object.keys(localStorage).some((k) => k.startsWith("liner.bars.")),
    ),
    false,
  );
  assert.deepEqual(await page.evaluate(() => window.seeks), []);
});
test("a thousand bars stay windowed, lost clock stays static and edits never cross tracks", async (t) => {
  const page = await reader(
    t,
    "desktop",
    "[00:00]First\n[29:58]Turn\n[33:18]Last",
  );
  await page.evaluate(() =>
    Object.assign(window.track, { duration: 2000000, position: 1798000 }),
  );
  await page
    .getByText("Turn", { exact: true })
    .and(page.locator(".live span"))
    .waitFor();
  await menu(page, "Bars");
  const current = page.locator(".measure[aria-current]");
  await current.filter({ hasText: "Turn" }).waitFor();
  assert.equal(await current.getAttribute("data-bar"), "900");
  assert.ok((await page.locator(".measure").count()) < 32);
  await page.evaluate(() => (window.track.positionKnown = false));
  await current.waitFor({ state: "hidden" });
  await page.evaluate(() => {
    localStorage.setItem('liner:"other"', "[00:00]Other");
    window.track.id = "other";
    window.track.title = "Replacement";
  });
  await page.locator(".measure").filter({ hasText: "Other" }).waitFor();
  assert.equal(
    await page.locator(".bar-word").filter({ hasText: "Turn" }).count(),
    0,
  );
});
test("standalone TXT stays readable before timing and supports manually placed, offline hits", async (t) => {
  const server = await readerServer(t, false);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    localStorage.setItem("liner.guide.seen", "1");
    window.__TAURI_INTERNALS__ = { invoke: async () => false };
  });
  await page.goto(server.resolvedUrls.local[0] + "reader.html");
  const file = {
    name: "words.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("New way\nStay"),
  };
  await page.getByLabel("Open lyrics · LRC or TXT").setInputFiles(file);
  await button(page, "Bars").click();
  assert.equal(await button(page, "Save bars").isDisabled(), true);
  await button(page, "Mark hits").click();
  await page.getByLabel("Start (ms)").fill("125");
  await button(page, "Set hit").click();
  await button(page, "Save bars").click();
  await page.locator(".measure").filter({ hasText: "New way" }).waitFor();
  assert.equal(await page.locator(".measure[aria-current]").count(), 0);
  await page
    .getByLabel("Replace lyrics")
    .setInputFiles({ ...file, buffer: Buffer.from("Other source") });
  await page.locator(".line").filter({ hasText: "Other source" }).waitFor();
  assert.equal(await page.locator(".bar-scroll").count(), 0);
});

test("provider fine timing survives offline restart, updates without a line change and yields to a local source", async (t) => {
  const server = await readerServer(t, false);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(7500);
  const file = `version: '1.0'
metadata: {artist: A, title: B}
lines:
- start_ms: 1006
  text: Blue rain
  words:
  - {text: 'Blue ', start_ms: 1006}
  - {text: rain, start_ms: 1444}
`;
  await page.addInitScript((file) => {
    localStorage.setItem("liner.guide.seen", "1");
    window.linerRequests = [];
    window.track = {
      artist: "A",
      title: "B",
      album: "C",
      id: "version",
      playing: false,
      position: 1444,
      duration: 8000,
    };
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "playback") return structuredClone(window.track);
        if (cmd === "lrclib") {
          window.linerRequests.push(args);
          if (sessionStorage.failed) throw Error("Rate limited");
          return {
            id: 123,
            syncedLyrics: "[00:01]Blue rain",
            plainLyrics: "Blue rain\nUntimed verse",
            hasWordSync: true,
            lyricsfile: sessionStorage.next ?? file,
          };
        }
        return null;
      },
    };
  }, file);
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator(".line").filter({ hasText: "Untimed verse" }).waitFor();
  assert.equal(await button(page, "Untimed verse").count(), 0);
  await menu(page, "Bars");
  const timed = (ms) =>
    page.getByRole("button", {
      name: new RegExp("rain .*" + ms + " milliseconds"),
    });
  await timed(1444).waitFor();
  await page.evaluate(() => (sessionStorage.failed = "1"));
  await page.reload();
  await timed(1444).waitFor();
  await page.waitForFunction(() => window.linerRequests.length > 0);
  assert.deepEqual(
    await page.evaluate(() => window.linerRequests[0].revision),
    { id: 123, etag: undefined, modified: undefined },
  );
  await page.evaluate((file) => {
    delete sessionStorage.failed;
    sessionStorage.next = file.replace("1444", "2444");
  }, file);
  await page.reload();
  await timed(2444).waitFor();
  await page.getByText("Track options", { exact: true }).click();
  await page.locator('input[accept=".lrc"]').setInputFiles({
    name: "local.lrc",
    mimeType: "text/plain",
    buffer: Buffer.from("[00:01]Blue rain"),
  });
  await page.locator(".measure").filter({ hasText: "Blue rain" }).waitFor();
  assert.equal(await timed(2444).count(), 0);
  await page.reload();
  await page.locator(".measure").filter({ hasText: "Blue rain" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.linerRequests), []);
  await button(page, "Settings").click();
  page.once("dialog", (d) => d.accept());
  await button(page, "Clear downloaded lyrics").click();
  await page.getByText("Downloaded lyrics cleared.").waitFor();
  const count = await page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const r = indexedDB.open("liner-lrclib");
      r.onsuccess = () => resolve(r.result);
    });
    const read = db.transaction("recordings").objectStore("recordings").count();
    return new Promise((resolve) => {
      read.onsuccess = () => {
        db.close();
        resolve(read.result);
      };
    });
  });
  assert.equal(count, 0);
  assert.deepEqual(await page.locator(".measure .bar-hit").allTextContents(), [
    "Blue ",
    "rain",
  ]);
});

test("dense lines, graphemes and simultaneous voices fit the boxes at double zoom", async (t) => {
  const page = await reader(
    t,
    "desktop",
    [
      "[00:00]Mixed e\u0301lan 東京 שלום late endings and a longer line that has to wrap around the edge of the measure",
      "[00:00]An echo",
      "[00:02]<00:02.000>Start <00:02.035>right <00:02.060>here <00:02.072>again",
      "[00:04]<00:04.040>Long <00:05.955>windowpane",
    ].join("\n"),
  );
  await page.setViewportSize({ width: 360, height: 800 });
  await menu(page, "Bars");
  await checkFittedRows(page);
  await menu(page, "Edit bars");
  await page.getByRole("combobox", { name: "Zoom" }).selectOption("2");
  await button(page, "Save bars").click();
  await checkFittedRows(page);
});
test("marking stops when playback pauses and undo removes the captured start", async (t) => {
  const page = await reader(t, "desktop", "[00:00]This time\n[00:10]Next");
  await menu(page, "Bars");
  await menu(page, "Edit bars");
  await button(page, "Mark hits").click();
  await page.evaluate(() => (window.track.playing = true));
  await button(page, "Start marking").click();
  await page.keyboard.press("Space");
  await page
    .locator(".mark-words [aria-current=true]")
    .filter({ hasText: "time" })
    .waitFor();
  await page.evaluate(() => (window.track.playing = false));
  await button(page, "Start marking").waitFor();
  await button(page, "Previous").click();
  assert.ok(Number(await page.getByLabel("Start (ms)").inputValue()) >= 4500);
  await button(page, "Undo").click();
  assert.equal(await page.getByLabel("Start (ms)").inputValue(), "");
});
