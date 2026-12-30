import assert from "node:assert/strict";
import test from "node:test";
import { reader } from "./bar-fixture.mjs";

const source = [
  "[bpm:120]",
  "[meter:4/4]",
  "[00:00]<00:00>One <00:00.500>two <00:01.875>pa<00:02.000>per<00:02.200>",
  "[00:04][Instrumental]",
  "[00:06]<00:06>Long<00:09.250>",
  "[00:10]Done",
].join("\n");

// Read rendered positions, not just the timing model. A seek may stay in
// the same beat, where the syllable and React event time need not change.
async function check(page, ms, bar, beat, word) {
  await page.evaluate((at) => {
    window.track.position = at;
  }, ms);
  await page.waitForFunction(
    ({ bar, beat, fraction }) => {
      const row = document.querySelector(
        `.measure[data-bar="${bar}"][aria-current]`,
      );
      if (!row?.querySelector(`[data-pulse="${beat}"]`)) return false;
      const box = row.getBoundingClientRect();
      const tick = document
        .querySelector(".bar-needle")
        .getBoundingClientRect();
      return (
        Math.abs(tick.left - box.left - fraction * box.width) < 0.1 &&
        Math.abs(tick.top - box.top) < 0.1 &&
        tick.height === box.height
      );
    },
    { bar, beat, fraction: (ms % 2000) / 2000 },
  );
  assert.equal(await page.locator("[data-pulse]").count(), 1);
  const active = await page.locator(".bar-hit[data-live]").allTextContents();
  assert.equal(active.join("").trim(), word);
}

for (const kind of ["desktop", "phone"]) {
  test(`${kind}: silent beat sweep shares the lyric clock across seeks, holds and rests`, async (t) => {
    const page = await reader(t, kind, source);
    if (kind === "desktop")
      await page.getByText("Track options", { exact: true }).click();
    await page.getByRole("button", { name: "Bars", exact: true }).click();
    await page.locator('[data-bar="3"] [data-pulse="2"]').waitFor();
    const tempo = page.locator(".bar-tempo");
    assert.deepEqual(await tempo.locator(":scope > *").allTextContents(), [
      "120 BPM",
      "4/4",
      "From file or player",
    ]);
    const needle = page.locator(".bar-needle");
    assert.equal(
      await needle.isVisible(),
      false,
      "reduced motion steps without a sweep",
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await check(page, 499, 1, 1, "One");
    await check(page, 500, 1, 2, "two");
    await check(page, 1875, 1, 4, "pa");
    await check(page, 2000, 2, 1, "per");
    await check(page, 4500, 3, 2, "");
    await check(page, 4637, 3, 2, "");
    await check(page, 8750, 5, 2, "Long");
    await check(page, 0, 1, 1, "One");
    assert.equal(await tempo.locator("strong").innerText(), "120 BPM");
    await page.evaluate(() => {
      window.track.positionKnown = false;
    });
    await needle.waitFor({ state: "hidden" });
    assert.equal(await page.locator("[data-pulse]").count(), 0);
    assert.deepEqual(await page.evaluate(() => window.seeks), []);
  });
}

test("Bars follows an edited tempo and meter across the exact downbeat in both directions", async (t) => {
  const page = await reader(t, "desktop", source);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const options = page.getByText("Track options", { exact: true });
  await options.click();
  await button("Bars").click();
  await page.locator(".bar-tempo").waitFor();
  await options.click();
  await button("Edit bars").click();
  await page.getByText("Correct drift or change meter").click();
  await button("New tempo or meter").click();
  await page.getByLabel("Time (ms)", { exact: true }).fill("2000");
  await page.getByLabel("New BPM").fill("87.5");
  await page
    .getByRole("combobox", { name: "Meter", exact: true })
    .last()
    .selectOption("6/8");
  await button("Add mark").click();
  await button("Save bars").click();
  for (const [at, bpm, meter] of [
    [1999, 120, "4/4"],
    [2000, 87.5, "6/8"],
    [50, 120, "4/4"],
  ]) {
    await page.evaluate((ms) => {
      window.track.position = ms;
    }, at);
    const tempo = page.locator(".bar-tempo");
    await tempo.getByText(bpm + " BPM", { exact: true }).waitFor();
    assert.deepEqual(await tempo.locator(":scope > *").allTextContents(), [
      bpm + " BPM",
      meter,
      "Custom",
    ]);
  }
});
