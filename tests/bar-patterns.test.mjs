import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { dictionary } from "cmu-pronouncing-dictionary";
import { reader, attachLyrics, checkFittedRows } from "./bar-fixture.mjs";
import { lyricLines, phrases, hitsFor } from "../src/barLyrics.ts";
import { pronunciations, rhymes } from "../src/barRhymes.ts";

const passage = [
  "[bpm:120]",
  "[meter:4/4]",
  "[00:00]Round, round, round the square",
  "[00:01.860]Paper boats drift down the river",
  "[00:04]Where do the lanterns go when the moon is low?",
  "[00:06]Where do the lanterns go after the parade?",
  "[00:08]Overwhelmed in overdrive",
  "[00:10]<00:10.000>Truuuuuuuuuuuth<00:15.100>",
  "[00:16][Instrumental]",
  "[00:18]All quiet on the avenue",
  "[00:20]<00:20>Street <00:20.55>lights <00:21>coming <00:21.5>through",
].join("\n");

function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}
async function open(page, kind) {
  if (kind === "desktop")
    await page.getByText("Track options", { exact: true }).click();
  await button(page, "Bars").click();
}
async function shot(page, name) {
  if (process.env.LINER_BARS_SHOTS)
    await page.screenshot({
      path: join(process.env.LINER_BARS_SHOTS, name + ".png"),
      animations: "disabled",
    });
}
for (const kind of ["desktop", "phone"])
  test(
    kind +
      ": the downbeat splits paper, repeats share color and a held note crosses two more bars",
    async (t) => {
      const page = await reader(t, kind, passage);
      await open(page, kind);
      const row = (n) => page.locator(`[data-bar="${n}"]`);
      const words = (n) => row(n).locator(".bar-word");
      await page
        .getByRole("button", { name: /matching opening/ })
        .first()
        .waitFor();
      const firstPart = row(1).locator('.bar-hit[data-line="1"]');
      assert.equal(await firstPart.getAttribute("data-beat"), "4");
      assert.equal(await firstPart.textContent(), "Pa");
      assert.equal(await firstPart.getAttribute("data-timing"), "line");
      const secondPart = row(2).locator(".bar-hit").first();
      assert.equal(await secondPart.textContent(), "per ");
      assert.equal(await secondPart.getAttribute("data-beat"), "1");
      assert.equal(await secondPart.getAttribute("data-timing"), "estimated");
      assert.equal(await row(1).locator(".bar-cell").count(), 4);
      assert.equal(await row(2).locator(".bar-cell").count(), 4);
      assert.equal(
        await page
          .locator('.bar-hit[data-line="1"]')
          .allTextContents()
          .then((text) => text.join("")),
        "Paper boats drift down the river",
      );
      const colors = (n) =>
        words(n).evaluateAll((all) => all.map((w) => w.dataset.tone));
      const [a, b, c, over] = await Promise.all([1, 3, 4, 5].map(colors));
      assert.ok(a[0] && b[0] && over[0]);
      assert.equal(new Set(a.slice(0, 3)).size, 1);
      assert.equal(new Set([...b.slice(0, 6), ...c.slice(0, 6)]).size, 1);
      assert.deepEqual(over.slice(0, 2), over.slice(4, 6));
      assert.notEqual(over[0], over[2]);
      assert.notEqual(a[0], b[0]);
      // Only the view preference should persist until the listener edits.
      assert.deepEqual(
        await page.evaluate(() =>
          Object.keys(localStorage).filter((k) =>
            k.startsWith("liner.bars.v1:"),
          ),
        ),
        ["liner.bars.v1:layout"],
      );
      await shot(page, kind + "-phrases");
      await words(3).first().click();
      assert.equal(await row(4).locator('[aria-pressed="true"]').count(), 6);
      await page.keyboard.press("Escape");
      await page.locator(".bar-scroll").click({ position: { x: 1, y: 1 } });
      await page.mouse.move(0, 0);
      // Follow each side of the downbeat with the real reader clock.
      await page.evaluate(() => (window.track.position = 1860));
      await firstPart.and(page.locator("[data-live]")).waitFor();
      await row(1).and(page.locator("[aria-current]")).waitFor();
      const description = await secondPart
        .locator("button")
        .getAttribute("aria-label");
      const start = Number(
        description.match(/estimated (\d+) milliseconds/)[1],
      );
      assert.ok(start >= 2000 && start < 2500);
      await page.evaluate((at) => (window.track.position = at + 10), start);
      await secondPart.and(page.locator("[data-live]")).waitFor();
      await row(2).and(page.locator("[aria-current]")).waitFor();
      assert.equal(await firstPart.getAttribute("data-live"), null);
      await shot(page, kind + "-split");
      await page.evaluate(() => (window.track.position = 14500));
      await row(8).and(page.locator("[aria-current]")).waitFor();
      await row(6).locator("[data-live]").waitFor();
      assert.equal(
        await page.locator(".bar-word").filter({ hasText: "Truuu" }).count(),
        1,
      );
      for (const n of [7, 8]) {
        assert.equal(await row(n).getAttribute("data-sustain"), "true");
        assert.equal(await row(n).textContent(), "");
      }
      assert.equal(await row(9).getAttribute("data-empty"), "true");
      assert.equal(await row(9).textContent(), "");
      await shot(page, kind + "-hold");
      await page.evaluate(() => (window.track.position = 15100));
      await row(6).locator("[data-live]").waitFor({ state: "detached" });
      assert.equal(await row(11).locator(".bar-cell").count(), 4);
      assert.deepEqual(await page.evaluate(() => window.seeks), []);
    },
  );

const busy = [
  "[bpm:120]",
  "[meter:4/4]",
  "[00:00]<00:00>Bright <00:00.06>white <00:00.12>light <00:00.25>fades <00:00.78>blue <00:01.40>now",
  "[00:00]Sky",
  "[00:02]<00:02>pa<00:02.22>per <00:02.33>birds\u2002\u2002<00:02.75>take <00:03.44>flight",
  "[00:04]<00:04>e\u0301lan <00:04.5>moon <00:05>東京 <00:05.750>Truuuuuuuuuuuuuth<00:09>",
  "[00:10]Go",
].join("\n");

async function checkRows(page) {
  const pane = page.getByRole("region", { name: "Lyrics in bars" });
  await pane.getByText("Bright", { exact: true }).waitFor();
  await checkFittedRows(page);
  assert.deepEqual(
    await pane.locator('[data-bar="1"] .bar-cell').allTextContents(),
    ["Bright Skywhite light fades ", "blue ", "now", ""],
  );
  assert.equal(
    await pane.locator('[data-bar="2"]').textContent(),
    "paper birds\u2002\u2002take flight",
  );
  assert.equal(
    await pane.locator('[data-bar="3"]').textContent(),
    "e\u0301lan moon 東京 Truuuuuuuuuuuuuth",
  );
}

test("phone: dense beats, simultaneous voices and long words stay on one row through saved zoom and rotation", async (t) => {
  const page = await reader(t, "phone", busy);
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, "phone");
  await checkRows(page);
  const bright = page.getByRole("button", { name: /^Bright .*bar 1/ });
  const tone = await bright.getAttribute("data-tone");
  assert.ok(tone);
  await button(page, "Edit bars").click();
  await page.getByRole("combobox", { name: "Zoom" }).selectOption("3");
  await page
    .getByRole("combobox", { name: "Timing", exact: true })
    .selectOption("Words");
  await button(page, "Save bars").click();
  await checkRows(page);
  await page.reload();
  await attachLyrics(page, busy);
  await checkRows(page);
  await button(page, "Edit bars").click();
  assert.equal(
    await page.getByRole("combobox", { name: "Zoom" }).inputValue(),
    "3",
  );
  await button(page, "Cancel").click();
  for (const [width, height] of [
    [844, 390],
    [360, 800],
  ]) {
    await page.setViewportSize({ width, height });
    await checkRows(page);
    assert.equal(await bright.getAttribute("data-tone"), tone);
    await page.evaluate(() => (window.track.position = 120));
    await page
      .locator(".bar-hit[data-live]")
      .filter({ hasText: "light" })
      .waitFor();
    await page.evaluate(() => (window.track.position = 5750));
    await page
      .locator(".bar-hit[data-live]")
      .filter({ hasText: "Truuu" })
      .waitFor();
    await page.locator(".bar-scroll").scrollIntoViewIfNeeded();
    await shot(page, "phone-fit-" + width);
  }
  assert.deepEqual(await page.evaluate(() => window.seeks), []);
});

test("phone: changing system text size refits the open sheet without a viewport resize", async (t) => {
  const page = await reader(t, "phone", busy);
  await open(page, "phone");
  const short = page.getByText("Go", { exact: true });
  await short.waitFor();
  const before = await short.boundingBox();
  const rowHeight = await page
    .locator('[data-bar="6"]')
    .evaluate((el) => el.offsetHeight);
  // As in WebView, text zoom changes DOM glyphs but not canvas measurements.
  await page.evaluate(
    () => (document.body.style.webkitTextSizeAdjust = "200%"),
  );
  await page.waitForFunction(
    (h) => document.querySelector('[data-bar="6"]').offsetHeight > h * 1.5,
    rowHeight,
  );
  assert.ok((await short.boundingBox()).height > before.height * 1.5);
  await checkRows(page);
});

test("phone: rotation keeps the same bar at the top while browsing at 3x zoom", async (t) => {
  const lines = Array.from(
    { length: 12 },
    (_, i) => "[00:" + String(i * 2).padStart(2, "0") + "]Boat",
  );
  const page = await reader(
    t,
    "phone",
    ["[bpm:120]", "[meter:4/4]", ...lines].join("\n"),
  );
  await page.setViewportSize({ width: 840, height: 360 });
  await open(page, "phone");
  await button(page, "Edit bars").click();
  await page.getByRole("combobox", { name: "Zoom" }).selectOption("3");
  await button(page, "Save bars").click();
  const pane = page.locator(".bar-scroll");
  await pane.locator('[data-bar="3"] .bar-word').click();
  await button(page, "Resume live").waitFor();
  const bar = pane.locator('[data-bar="5"]');
  const initial = await bar.evaluate((row) => {
    row.closest(".bar-scroll").scrollTop =
      row.offsetTop + row.offsetHeight * 0.75;
    return row.offsetHeight;
  });
  await pane.locator('[data-bar="9"]').waitFor();
  await page.setViewportSize({ width: 320, height: 680 });
  await page.waitForFunction(
    (h) => document.querySelector('[data-bar="5"]')?.offsetHeight < h,
    initial,
  );
  const fraction = await bar.evaluate(
    (row) =>
      (row.closest(".bar-scroll").scrollTop - row.offsetTop) / row.offsetHeight,
  );
  assert.ok(
    Math.abs(fraction - 0.75) < 0.03,
    "same position within bar 5: " + fraction,
  );
  assert.deepEqual(await page.evaluate(() => window.seeks), []);
});

function wordFixture() {
  const lines = [1000, 4000, 8000].map((start_ms) => ({
    start_ms,
    text: "Glass birds turn back",
    words: ["Glass ", "birds ", "turn ", "back"].map((text, i) => ({
      text,
      start_ms: start_ms + [0, 190, 510, 680][i],
    })),
  }));
  return {
    id: 123,
    hasWordSync: true,
    lyricsfile: JSON.stringify({ version: "1.0", metadata: {}, lines }),
    syncedLyrics:
      "[00:01.010]Glass birds turn back\n[00:04]Glass birds, turn back\n[00:08.280]Glass (birds) turn back!\n[00:09][Instrumental]",
  };
}
for (const kind of ["desktop", "phone"])
  test(
    kind +
      ": provider timing drives the visible highlight through punctuation and timestamp differences",
    async (t) => {
      const page = await reader(t, kind, wordFixture());
      await page.evaluate(() => {
        window.track.playing = false;
        window.track.position = 1700;
      });
      await page
        .locator("[data-line]")
        .filter({ hasText: "Glass" })
        .first()
        .waitFor();
      await open(page, kind);
      const live = page.locator(".bar-hit[data-live]");
      const check = async (line, at, text) => {
        await page.evaluate((ms) => (window.track.position = ms), at);
        await live
          .and(page.locator(`[data-line="${line}"]`))
          .filter({ hasText: text })
          .waitFor();
        assert.deepEqual(
          (await live.allTextContents()).map((s) => s.trim()),
          [text],
        );
        const group = page.locator(`.bar-hit[data-line="${line}"]`);
        assert.equal(
          await group.and(page.locator('[data-timing="source"]')).count(),
          4,
        );
        const starts = await group
          .locator("button")
          .evaluateAll((buttons) =>
            buttons.map((b) =>
              Number(
                b.getAttribute("aria-label").match(/(\d+) milliseconds/)[1],
              ),
            ),
          );
        assert.deepEqual(
          starts,
          [0, 190, 510, 680].map((ms) => [1000, 4000, 8000][line] + ms),
        );
      };
      await check(0, 1700, "back");
      await check(1, 4509, "birds,");
      await shot(page, kind + "-word-sync");
      await check(1, 4510, "turn");
      await check(1, 4680, "back");
      await check(2, 8190, "(birds)");
      await page.evaluate(() => (window.track.position = 9000));
      await live.waitFor({ state: "detached" });
      assert.deepEqual(await page.evaluate(() => window.seeks), []);
    },
  );

for (const kind of ["desktop", "phone"])
  test(
    kind +
      ": moving playback follows a syncopated repeat through a downbeat and stops at the break",
    async (t) => {
      const source = [
        "[bpm:120]",
        "[00:00]<00:00>pa<00:00.125>per <00:00.480>boats <00:00.575>on <00:01.050>blue <00:01.260>glass",
        "[00:02]<00:02>pa<00:02.125>per <00:02.480>boats <00:02.575>on <00:03.050>blue <00:03.260>glass",
        "[00:05.900]paper boats on blue glass",
        "[00:07.500][Instrumental]",
      ].join("\n");
      const page = await reader(t, kind, source, true);
      await open(page, kind);
      const row = page.locator('.bar-hit[data-line="2"]');
      await row.first().waitFor();
      assert.deepEqual(
        await row.evaluateAll((els) => els.map((e) => e.dataset.timing)),
        ["line", ...Array(5).fill("estimated")],
      );
      await page.clock.pauseAt(new Date(Date.now() + 2000));
      await page.evaluate(() => {
        const start = performance.now();
        window.track.playing = true;
        Object.defineProperty(window.track, "position", {
          get: () => 4500 + performance.now() - start,
        });
      });
      let position = 4500;
      for (const [stamp, word] of [
        [5900, "pa"],
        [6025, "per"],
        [6380, "boats"],
        [6475, "on"],
        [6950, "blue"],
        [7160, "glass"],
        [7500, ""],
      ]) {
        await page.clock.runFor(stamp + 30 - position);
        position = stamp + 30;
        const active = page.locator(".bar-hit[data-live]");
        if (!word) {
          await active.waitFor({ state: "detached" });
          continue;
        }
        await active.filter({ hasText: word }).waitFor();
        assert.deepEqual(
          (await active.allTextContents()).map((s) => s.trim()),
          [word],
        );
        assert.equal(
          await active.evaluate((el) => el.closest(".measure").dataset.bar),
          stamp < 6000 ? "3" : "4",
        );
        if (word === "per") await shot(page, kind + "-repeat");
      }
      assert.deepEqual(await page.evaluate(() => window.seeks), []);
    },
  );

test("Bars stays selected while the next track loads, then uses that recording's timing", async (t) => {
  const page = await reader(t, "desktop", passage);
  await open(page, "desktop");
  await page.locator(".bar-scroll").waitFor();
  await page.evaluate(() => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = (cmd, args) =>
      cmd === "lrclib"
        ? new Promise((resolve) => {
            window.finishLoading = () =>
              resolve({
                id: 42,
                syncedLyrics:
                  "[bpm:100]\n[meter:3/4]\n[00:00]<00:00>Silver <00:00.600>paper <00:01.200>plane",
              });
          })
        : invoke(cmd, args);
    Object.assign(window.track, {
      id: "different",
      title: "New track",
      position: 0,
    });
  });
  await page.getByRole("status", { name: "Preparing bars" }).waitFor();
  await page.waitForFunction(() => !!window.finishLoading);
  assert.equal(await page.locator(".line,.bar-word").count(), 0);
  await page.evaluate(() => window.finishLoading());
  const first = page.locator(".measure[aria-current]");
  await first.filter({ hasText: "Silver" }).waitFor();
  assert.deepEqual(await first.locator(".bar-cell").allTextContents(), [
    "Silver ",
    "paper ",
    "plane",
  ]);
  assert.equal(await page.getByRole("dialog").count(), 0);
});

test("a supplied end on a single-word line survives the provider adapter", () => {
  const file =
    "version: '1.0'\nmetadata: {}\nlines:\n- {start_ms: 1000, end_ms: 8100, text: Lantern}";
  const lines = lyricLines("[00:01]Lantern", file, 12000);
  const hits = hitsFor(lines, phrases(lines, {}, dictionary), true, 0, 12000);
  assert.deepEqual(
    hits.map((h) => h.units[0].word),
    ["Lan", "tern"],
  );
  assert.equal(hits[0].handoff, hits[1].at);
  assert.equal(hits[1].end, 8100);
});

test("spelling alone does not extend a word and matching can be turned off", () => {
  const lines = lyricLines("[00:01]Truuuuuth\n[00:11]Booth", undefined, 12000);
  const parts = phrases(lines, {});
  assert.equal(hitsFor(lines, parts, true, 0, 12000)[0].end, undefined);
  assert.deepEqual(
    pronunciations(dictionary, "Truuuuuth"),
    pronunciations(dictionary, "truth"),
  );
  const text = lyricLines(passage, undefined, 24000);
  for (const mode of ["ends", "off"]) {
    assert.ok(
      [...rhymes(phrases(text, {}), dictionary, mode).families.values()]
        .flat()
        .every((k) => !k.startsWith("repeat:") && !k.startsWith("prefix:")),
    );
  }
  const manual = phrases(text, { "4:0": { family: "" } });
  assert.equal(rhymes(manual, dictionary, "both").families.has("4:0"), false);
});
