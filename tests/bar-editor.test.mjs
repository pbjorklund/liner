import test from "node:test";
import assert from "node:assert/strict";
import { reader, attachLyrics } from "./bar-fixture.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
async function menu(page, name) {
  if (!page.url().endsWith("phone.html"))
    await page.getByText("Track options", { exact: true }).click();
  await button(page, name).click();
}
const select = (page, name, value) =>
  page.getByRole("combobox", { name, exact: true }).selectOption(value);
const source = [
  "[bpm:120]",
  "[meter:4/4]",
  "[00:00]<00:00>pa<00:00.280>per <00:01.600>sail",
  "[00:02]<00:02>pa<00:02.280>per <00:03.600>sail",
  "[00:04]<00:04>stone <00:05.750>light<00:08.500>",
  "[00:09]blue birds",
].join("\n");
async function open(t, kind) {
  const page = await reader(t, kind, source);
  await menu(page, "Bars");
  await page
    .locator(".measure[aria-current]")
    .filter({ hasText: "stone" })
    .waitFor();
  return page;
}
async function reload(page, kind) {
  await page.reload();
  if (kind === "phone") await attachLyrics(page, source);
  await page.locator(".bar-sheet").waitFor();
}
const records = (page) =>
  page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => /^liner\.bars\.v1:[a-f0-9]{64}$/.test(key))
      .map(([, value]) => JSON.parse(value)),
  );
async function mark(page) {
  await menu(page, "Edit bars");
  await button(page, "Mark hits").click();
}
const hit = (page, id) => page.locator('[data-hit="' + id + '"]');
async function checkPlayback(page, position, word) {
  await page.evaluate((ms) => (window.track.position = ms), position);
  const live = page.locator(".bar-hit[data-live]");
  await live.filter({ hasText: word }).waitFor();
  assert.deepEqual(
    (await live.allTextContents()).map((s) => s.trim()),
    [word],
  );
}

for (const kind of ["desktop", "phone"]) {
  test(
    kind +
      ": reject reversed or empty hit intervals and invalid nudges without losing the draft",
    async (t) => {
      const page = await open(t, kind);
      await mark(page);
      const start = page.getByLabel("Start (ms)"),
        end = page.getByLabel("End (ms)");
      await button(page, "Skip").click();
      assert.equal(await start.inputValue(), "280");
      const canSet = () => button(page, "Set hit").isEnabled();
      for (const ms of ["1601", "1600", "0", "-10", "23999", "24000", "3.5"]) {
        await start.fill(ms);
        assert.equal(await canSet(), false, "start at " + ms);
      }
      await start.fill("1595");
      assert.equal(await canSet(), true);
      assert.ok(await button(page, "+10 ms").isDisabled());
      await start.fill("5");
      assert.ok(await button(page, "-10 ms").isDisabled());
      await start.fill("355");
      for (const ms of ["355", "354", "359.5", "24001"]) {
        await end.fill(ms);
        assert.equal(await canSet(), false, "end at " + ms);
        assert.ok(await button(page, "-10 ms").isDisabled());
      }
      await end.fill("365");
      assert.equal(await canSet(), true);
      assert.ok(await button(page, "+10 ms").isDisabled());
      await button(page, "Set hit").click();
      await button(page, "Undo").click();
      assert.equal(await start.inputValue(), "280");
      assert.equal(await end.inputValue(), "");
      await button(page, "Cancel").click();
      assert.deepEqual(await records(page), []);
      assert.deepEqual(await page.evaluate(() => window.seeks), []);
    },
  );

  test(
    kind +
      ": confirming a repeat and joining a hit persist on this file only, with no saved estimates",
    async (t) => {
      const page = await open(t, kind);
      const repeat = page.getByRole("button", {
        name: /repeated phrase paper sail/,
      });
      assert.equal(await repeat.count(), 6);
      await mark(page);
      await button(page, "Confirm repeat: paper sail").click();
      await select(page, "Passage", "2");
      await button(page, "Skip").click();
      await page.getByLabel("Start (ms)").fill("5600");
      await button(page, "Set hit").click();
      await button(page, "Save bars").click();
      assert.equal(await repeat.count(), 6);
      await reload(page, kind);
      assert.equal(await repeat.count(), 6);
      const [record] = await records(page);
      assert.deepEqual(Object.values(record.versions), [
        {
          "0:0": { family: "repeat:paper sail" },
          "2:6": { at: 5600, end: 8500 },
        },
      ]);
      await checkPlayback(page, 5600, "light");
      await checkPlayback(page, 8499, "light");
      await page.evaluate(() => (window.track.position = 8500));
      await page.locator(".bar-hit[data-live]").waitFor({ state: "detached" });
      assert.equal(
        await page.locator(".bar-word").filter({ hasText: "light" }).count(),
        1,
      );
      await mark(page);
      await button(page, "Skip").click();
      await button(page, "Join previous").click();
      await button(page, "Save bars").click();
      await reload(page, kind);
      assert.equal(await hit(page, "0:0").innerText(), "paper");
      assert.equal(await hit(page, "0:2").count(), 0);
      assert.match(
        await hit(page, "2:6").getAttribute("aria-label"),
        /5600 milliseconds/,
      );
      const replace = async (text) => {
        if (kind === "desktop")
          await page.getByText("Track options", { exact: true }).click();
        await page
          .locator('input[accept*=".lrc"]')
          .first()
          .setInputFiles({
            name: "replace.lrc",
            mimeType: "text/plain",
            buffer: Buffer.from(text),
          });
      };
      await replace(source.replace("stone", "glass"));
      await hit(page, "2:0").filter({ hasText: "glass" }).waitFor();
      assert.equal(await hit(page, "0:2").count(), 1);
      assert.match(
        await hit(page, "2:6").getAttribute("aria-label"),
        /5750 milliseconds/,
      );
      if (kind === "desktop") await page.keyboard.press("Escape");
      await replace(source);
      await hit(page, "2:0").filter({ hasText: "stone" }).waitFor();
      assert.match(
        await hit(page, "2:6").getAttribute("aria-label"),
        /5600 milliseconds/,
      );
      assert.deepEqual(await page.evaluate(() => window.seeks), []);
    },
  );

  test(
    kind +
      ": zoom follows the active word across beat columns, stops while browsing and resumes without seeking",
    async (t) => {
      const page = await open(t, kind);
      const pane = page.locator(".bar-scroll");
      await menu(page, "Edit bars");
      await select(page, "Zoom", "3");
      await button(page, "Save bars").click();
      const width = await pane.evaluate(
        (el) => el.scrollWidth / el.clientWidth,
      );
      if (kind === "phone") assert.equal(width, 1);
      else assert.ok(width > 2);
      async function visible() {
        const inside = await pane.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const word = el
            .querySelector("[data-live] .bar-word")
            .getBoundingClientRect();
          return (
            word.left >= box.left &&
            word.right <= box.right &&
            word.top >= box.top &&
            word.bottom <= box.bottom
          );
        });
        assert.ok(inside, "active lyric is inside the scrollable pane");
      }
      await checkPlayback(page, 5750, "light");
      await visible();
      await checkPlayback(page, 4000, "stone");
      await visible();
      await hit(page, "2:0").click();
      const held = await pane.evaluate((el) => el.scrollLeft);
      await checkPlayback(page, 5750, "light");
      assert.equal(await pane.evaluate((el) => el.scrollLeft), held);
      await button(page, "Resume live").click();
      await visible();
      await checkPlayback(page, 2000, "pa");
      await visible();
      assert.deepEqual(await page.evaluate(() => window.seeks), []);
    },
  );
}

test("split, join and undo move a marked release with the final part, not the opening syllable", async (t) => {
  const page = await open(t, "desktop");
  await mark(page);
  await select(page, "Passage", "2");
  await button(page, "Skip").click();
  const start = page.getByLabel("Start (ms)"),
    end = page.getByLabel("End (ms)");
  await start.fill("5600");
  await end.fill("8100");
  await button(page, "Set hit").click();
  await select(page, "Split", "2");
  assert.equal(await end.inputValue(), "");
  await button(page, "Skip").click();
  assert.equal(await end.inputValue(), "8100");
  assert.equal(await start.inputValue(), "");
  await page.getByText(/Estimated start:/).waitFor();
  await button(page, "Join previous").click();
  assert.equal(await start.inputValue(), "5600");
  assert.equal(await end.inputValue(), "8100");
  await button(page, "Undo").click();
  await button(page, "Save bars").click();
  await reload(page, "desktop");
  await checkPlayback(page, 7900, "ght");
  await page.evaluate(() => (window.track.position = 8100));
  await page.locator(".bar-hit[data-live]").waitFor({ state: "detached" });
  assert.equal(
    await page
      .locator('[data-timing="estimated"]')
      .filter({ hasText: "ght" })
      .count(),
    1,
  );
});

test("an invalid capture disarms without changing the syllable or saving a tap", async (t) => {
  const page = await open(t, "desktop");
  await mark(page);
  await page.evaluate(() => (window.track.playing = true));
  await button(page, "Start marking").click();
  await page.keyboard.press("Space");
  await page
    .getByRole("alert")
    .filter({ hasText: "tap was not saved" })
    .waitFor();
  assert.equal(await page.getByLabel("Start (ms)").inputValue(), "0");
  assert.equal(await button(page, "Undo").isDisabled(), true);
  await button(page, "Start marking").waitFor();
  await page.evaluate(() => (window.track.positionKnown = false));
  await page.locator(".measure[aria-current]").waitFor({ state: "detached" });
  assert.ok(await button(page, "Start marking").isDisabled());
  await button(page, "Cancel").click();
  await page.evaluate(() =>
    Object.assign(window.track, {
      positionKnown: true,
      playing: false,
      position: 2000,
    }),
  );
  await page
    .locator('.bar-hit[data-live][data-line="1"]')
    .filter({ hasText: "pa" })
    .waitFor();
  assert.deepEqual(await records(page), []);
});

test("resetting an unsaved hit restores both fields without replacing the source", async (t) => {
  const page = await open(t, "desktop");
  await mark(page);
  const start = page.getByLabel("Start (ms)"),
    end = page.getByLabel("End (ms)");
  await start.fill("150");
  await end.fill("220");
  await button(page, "Use original timing").click();
  assert.equal(await start.inputValue(), "0");
  assert.equal(await end.inputValue(), "");
  await button(page, "Cancel").click();
  assert.deepEqual(await records(page), []);
});

test("the editor won't push an untimed syllable past the next stamp", async (t) => {
  const page = await reader(
    t,
    "desktop",
    "[00:00]red blue <00:02.500>light\n[00:00]echo",
  );
  await menu(page, "Bars");
  await mark(page);
  await page.getByLabel("Start (ms)").fill("1000");
  const end = page.getByLabel("End (ms)");
  for (const ms of ["2500", "2600"]) {
    await end.fill(ms);
    assert.ok(await button(page, "Set hit").isDisabled());
  }
  await end.fill("1750");
  await button(page, "Set hit").click();
  await button(page, "Skip").click();
  await button(page, "Skip").click();
  await page.getByLabel("Start (ms)").fill("1500");
  assert.ok(await button(page, "Set hit").isDisabled());
  await button(page, "Cancel").click();
});

test("an invalid saved layout reports the failure and recovers with a fresh automatic map", async (t) => {
  const page = await open(t, "desktop");
  await menu(page, "Edit bars");
  await button(page, "Save bars").click();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) =>
      /^liner\.bars\.v1:[a-f0-9]{64}$/.test(k),
    );
    const value = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(
      key,
      JSON.stringify({ ...value, filter: "broken", detail: 0, language: 77 }),
    );
  });
  await reload(page, "desktop");
  assert.ok(
    await page.getByText(/Could not read the saved bar map/).isVisible(),
  );
  await menu(page, "Edit bars");
  await button(page, "Save bars").click();
  await reload(page, "desktop");
  assert.equal(
    await page.getByText(/Could not read the saved bar map/).count(),
    0,
  );
  const [clean] = await records(page);
  assert.deepEqual(
    [clean.language, clean.filter, clean.detail],
    ["English", "both", true],
  );
});

test("a corrupt beat map cannot erase good hit corrections when the listener saves again", async (t) => {
  const page = await open(t, "desktop");
  await mark(page);
  await button(page, "+10 ms").click();
  await button(page, "Save bars").click();
  const [before] = await records(page);
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) =>
      /^liner\.bars\.v1:[a-f0-9]{64}$/.test(k),
    );
    const value = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(
      key,
      JSON.stringify({
        ...value,
        automatic: false,
        grid: { ...value.grid, bpm: 0 },
      }),
    );
  });
  await reload(page, "desktop");
  assert.ok(
    await page.getByText(/Could not read the saved bar map/).isVisible(),
  );
  assert.match(
    await hit(page, "0:0").getAttribute("aria-label"),
    / 10 milliseconds/,
  );
  await menu(page, "Edit bars");
  await button(page, "Save bars").click();
  const [saved] = await records(page);
  assert.equal(saved.automatic, true);
  assert.deepEqual(saved.versions, before.versions);
});

test("a failed reset reports that the recording still has its saved edits", async (t) => {
  const page = await open(t, "desktop");
  await mark(page);
  await button(page, "+10 ms").click();
  await button(page, "Save bars").click();
  const before = await records(page);
  await page.evaluate(() => {
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key.startsWith("liner.bars.v1:"))
        throw new DOMException("denied", "SecurityError");
      return remove.call(this, key);
    };
  });
  await menu(page, "Edit bars");
  page.once("dialog", (d) => d.accept());
  await button(page, "Reset track").click();
  assert.ok(
    await page
      .getByText(/Could not remove the saved bar map/)
      .first()
      .isVisible(),
  );
  assert.deepEqual(await records(page), before);
  await reload(page, "desktop");
  assert.match(
    await hit(page, "0:0").getAttribute("aria-label"),
    / 10 milliseconds/,
  );
});

test("saving with no space left keeps the previous bar map on disk and the new map in memory", async (t) => {
  const page = await open(t, "desktop");
  await mark(page);
  await button(page, "+10 ms").click();
  await button(page, "Save bars").click();
  const before = await records(page);
  assert.equal(before.length, 1);
  await page.evaluate(() => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("liner.bars.v1:"))
        throw new DOMException("full", "QuotaExceededError");
      return put.call(this, key, value);
    };
  });
  await mark(page);
  await button(page, "+10 ms").click();
  await button(page, "Save bars").click();
  await page.getByText(/Changes apply to this session only/).waitFor();
  assert.deepEqual(await records(page), before);
  assert.match(
    await hit(page, "0:0").getAttribute("aria-label"),
    / 20 milliseconds/,
  );
  await reload(page, "desktop");
  assert.match(
    await hit(page, "0:0").getAttribute("aria-label"),
    / 10 milliseconds/,
  );
});

test("a clear in another reader closes a stale draft and cannot resurrect the deleted timing", async (t) => {
  const page = await open(t, "desktop");
  await mark(page);
  await button(page, "+10 ms").click();
  await button(page, "Save bars").click();
  await mark(page);
  await button(page, "+10 ms").click();
  const other = await page.context().newPage();
  await other.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await other.goto(page.url());
  await other.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("liner.bars.v1:")) localStorage.removeItem(key);
  });
  await page.locator(".bar-scroll").waitFor({ state: "hidden" });
  assert.equal(await page.locator("dialog.bar-editor").count(), 0);
  assert.deepEqual(await records(page), []);
  await menu(page, "Bars");
  assert.match(
    await hit(page, "0:0").getAttribute("aria-label"),
    / 0 milliseconds/,
  );
  assert.equal(await page.locator('[data-timing="marked"]').count(), 0);
});
