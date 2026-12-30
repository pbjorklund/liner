import assert from "node:assert/strict";
import test from "node:test";
import { reader, checkFittedRows } from "./bar-fixture.mjs";

const passage = [
  "[bpm:120]",
  "[meter:4/4]",
  "[00:00]Still steady stone at night",
  "[00:03]Past the rain",
  "[00:04]Keep green leaves in light",
  "[00:06]Catch the train",
  "[00:07.750][Instrumental]",
  "[00:08]One bell",
  "[00:10]One spell",
].join("\n");
for (const kind of ["desktop", "phone"])
  test(
    kind +
      ": Bars names the active rhyme scheme and explains selections without seeking",
    async (t) => {
      const page = await reader(t, kind, passage);
      if (kind === "desktop")
        await page.getByText("Track options", { exact: true }).click();
      await page.getByRole("button", { name: "Bars", exact: true }).click();
      const scheme = page.locator(".scheme");
      await scheme.filter({ hasText: "ABAB" }).waitFor();
      await page.locator(".bar-pattern").getByText("Alternating").waitFor();
      await scheme.locator("span:nth-child(3)[aria-current]").waitFor();
      assert.equal(
        await scheme.locator("span").first().getAttribute("data-tone"),
        await page
          .getByText("night", { exact: true })
          .getAttribute("data-tone"),
      );
      const word = page.locator(".bar-word");
      await word.filter({ hasText: "night" }).click();
      await page.locator(".bar-pattern").getByText("End rhyme").waitFor();
      await page.keyboard.press("Escape");
      await word.filter({ hasText: "Still" }).click();
      await page.locator(".bar-pattern").getByText("Alliteration").waitFor();
      assert.equal(
        await page.locator('.bar-word[aria-pressed="true"]').count(),
        3,
      );
      await page.keyboard.press("Escape");
      await word.filter({ hasText: "Keep" }).click();
      await page.locator(".bar-pattern").getByText("Assonance").waitFor();
      await page.keyboard.press("Escape");
      await page.evaluate(() => (window.track.position = 3200));
      await scheme.locator("span:nth-child(2)[aria-current]").waitFor();
      await page.evaluate(() => (window.track.position = 8500));
      await scheme.filter({ hasText: "AA" }).waitFor();
      await page.locator(".bar-pattern").getByText("Couplet").waitFor();
      await page.evaluate(() => (window.track.position = 15500));
      await page.locator('.measure[aria-current][data-bar="8"]').waitFor();
      await scheme.locator("span:nth-child(2)[aria-current]").waitFor();
      await page.evaluate(() => (window.track.position = 7900));
      await scheme.waitFor({ state: "detached" });
      if (kind === "phone") {
        await page.setViewportSize({ width: 320, height: 680 });
        await checkFittedRows(page);
      }
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.deepEqual(await page.evaluate(() => window.seeks), []);
    },
  );
