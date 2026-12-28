import assert from "node:assert/strict";
import test from "node:test";
import {
  button,
  change,
  current,
  next,
  reader,
  track,
} from "./playing-fixture.mjs";

const grid = (page) => page.getByRole("region", { name: "Lyrics in bars" });
const setting = (page) =>
  page.getByRole("switch", { name: "Show timed lyrics in bars" });
const stored = (page) =>
  page.evaluate(() => localStorage.getItem("liner.bars.v1:layout"));

// Check the target before tapping. Playwright would otherwise scroll a hidden
// control back into view and miss the problem during live playback.
async function reachable(control) {
  assert.ok(
    await control.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return (
        box.width >= 48 &&
        box.height >= 48 &&
        box.left >= 0 &&
        box.right <= innerWidth &&
        box.top >= 0 &&
        box.bottom <= innerHeight &&
        el.contains(document.elementFromPoint(box.x + 24, box.y + 24))
      );
    }),
    `Expected a visible touch target for ${await control.innerText()}`,
  );
}
async function selected(page, bars) {
  for (const [label, pressed] of [
    ["Lyrics", !bars],
    ["Bars", bars],
  ]) {
    const control = button(page, label);
    await reachable(control);
    assert.equal(await control.getAttribute("aria-pressed"), String(pressed));
  }
  assert.equal(await stored(page), bars ? "bars" : "lyrics");
  assert.ok(
    await page.evaluate(() => {
      const tools = document
        .querySelector(".bar-layout")
        .getBoundingClientRect();
      const cue = document
        .querySelector(".measure[aria-current],.line[aria-current]")
        .getBoundingClientRect();
      return (
        document.documentElement.scrollWidth <= innerWidth &&
        cue.top >= tools.bottom &&
        cue.bottom <= innerHeight
      );
    }),
    "The current lyric or bar should be visible below the controls",
  );
}

test("Android: tap Bars twice during live playback, then switch layouts with the keyboard", async (t) => {
  const page = await reader(t, { track: { ...track, position: 91000 } });
  await current(page).filter({ hasText: "Marker 9 1" }).waitFor();
  await page.waitForFunction(() => window.scrollY > 300);
  const bars = button(page, "Bars");
  await reachable(bars);
  await bars.tap();
  const measure = grid(page).locator(".measure[aria-current]");
  await measure.filter({ hasText: "Marker 9 1" }).waitFor();
  await selected(page, true);
  await reachable(button(page, "Edit bars"));
  await page.setViewportSize({ width: 720, height: 280 });
  await page.evaluate(
    () => (document.body.style.webkitTextSizeAdjust = "200%"),
  );
  await page.waitForFunction(() => {
    const pane = document.querySelector(".bar-scroll");
    return (
      pane.clientWidth >= pane.querySelector(".bar-sheet").offsetWidth &&
      pane.querySelector(".measure").offsetHeight > 60
    );
  });
  await selected(page, true);
  await change(page, { track: { ...track, playing: false } });
  await measure.filter({ hasText: "Marker 4 1" }).waitFor();
  await bars.tap();
  await current(page).filter({ hasText: "Marker 4 1" }).waitFor();
  await selected(page, false);
  assert.equal(await grid(page).count(), 0);
  await page
    .locator(".inline-note[aria-current]")
    .getByText("Note 1")
    .waitFor();
  await page.setViewportSize({ width: 760, height: 320 });
  await bars.press("Space");
  await measure.filter({ hasText: "Marker 4 1" }).waitFor();
  await selected(page, true);
  assert.ok(await bars.evaluate((el) => el === document.activeElement));
  await bars.press("Enter");
  await current(page).filter({ hasText: "Marker 4 1" }).waitFor();
  await selected(page, false);
  await page.setViewportSize({ width: 720, height: 280 });
  await page.waitForFunction(() => {
    const row = document.querySelector(".row.live").getBoundingClientRect();
    const buttons = document
      .querySelector(".bar-layout")
      .getBoundingClientRect();
    return row.height > 50 && row.top >= buttons.bottom - 1;
  });
  await selected(page, false);
  await page.evaluate(
    () => (document.body.style.webkitTextSizeAdjust = "100%"),
  );
  assert.deepEqual(
    await page.evaluate(() =>
      window.state.calls
        .filter(
          (name) =>
            ![
              "now_playing",
              "now_playing_enabled",
              "connected",
              "sign_in_ready",
            ].includes(name),
        )
        .sort(),
    ),
    ["lyrics", "notes", "search", "song"],
  );
  await bars.tap();
  await grid(page).waitFor();
  await change(page, { track: next });
  await page.getByRole("heading", { name: next.title }).waitFor();
  await measure.filter({ hasText: "Marker 0 2" }).waitFor();
  await selected(page, true);
  await button(page, "Lyrics").tap();
  await current(page).filter({ hasText: "Marker 0 2" }).waitFor();
  await selected(page, false);
});

test("Android: a failed layout save keeps the switch and reader in sync until restart", async (t) => {
  const page = await reader(t, { connected: false, track: null });
  const settings = button(page, "Settings");
  await settings.tap();
  await page.evaluate(() => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "liner.bars.v1:layout")
        throw new DOMException("full", "QuotaExceededError");
      return put.call(this, key, value);
    };
  });
  await setting(page).tap();
  await page.getByText(/only until you close Liner/).waitFor();
  await settings.tap();
  await attach(page, "[00:00]First cue");
  await grid(page).waitFor();
  await button(page, "Bars").tap();
  await page.getByText("First cue", { exact: true }).waitFor();
  await settings.tap();
  assert.equal(await setting(page).getAttribute("aria-checked"), "false");
  await setting(page).tap();
  await grid(page).waitFor();
  assert.equal(await stored(page), null);
  await page.reload();
  await settings.tap();
  assert.equal(await setting(page).getAttribute("aria-checked"), "false");
});

async function attach(page, text, replace = false) {
  await page
    .getByLabel(replace ? "Replace lyrics" : "Open lyrics · LRC or TXT")
    .setInputFiles({
      name: "fixture.lrc",
      mimeType: "text/plain",
      buffer: Buffer.from(text),
    });
}

test("Android: the Settings switch works before opening a file and shares the saved choice with the reader", async (t) => {
  const page = await reader(t, {
    connected: false,
    offline: true,
    car: true,
    track: null,
  });
  await page.setViewportSize({ width: 320, height: 680 });
  const settings = button(page, "Settings");
  const toggle = setting(page);
  const car = page.getByRole("switch", { name: "Show lyrics on Android Auto" });
  await settings.tap();
  await reachable(toggle);
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await toggle.press("Space");
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  assert.equal(await car.getAttribute("aria-checked"), "false");
  assert.equal(await stored(page), "bars");
  await page.reload();
  const text = "[00:00]Local cue\n[00:02]Second cue";
  await attach(page, text);
  await grid(page)
    .locator(".measure")
    .filter({ hasText: "Local cue" })
    .waitFor();
  await reachable(button(page, "Bars"));
  await button(page, "Edit bars").tap();
  await page.getByRole("combobox", { name: "Zoom" }).selectOption("2");
  await button(page, "Save bars").tap();
  await settings.tap();
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  await toggle.tap();
  await page.getByText("Local cue", { exact: true }).waitFor();
  await reachable(toggle);
  assert.equal(await stored(page), "lyrics");
  await settings.tap();
  await page.reload();
  await attach(page, text);
  await page.getByText("Local cue", { exact: true }).waitFor();
  await button(page, "Bars").tap();
  await grid(page).waitFor();
  await button(page, "Edit bars").tap();
  assert.equal(
    await page.getByRole("combobox", { name: "Zoom" }).inputValue(),
    "2",
  );
  await button(page, "Cancel").tap();
  await settings.tap();
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  page.once("dialog", (dialog) => dialog.accept());
  await button(page, "Clear bar maps").tap();
  await page.getByText("Bar maps cleared.").waitFor();
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  assert.equal(await car.getAttribute("aria-checked"), "false");
  assert.equal(await stored(page), null);
  assert.equal(await grid(page).count(), 0);
  await toggle.tap();
  await grid(page).waitFor();
  await reachable(toggle);
  await settings.tap();
  await reachable(button(page, "Bars"));
  await attach(page, "Untimed words", true);
  await page.getByText("Untimed words", { exact: true }).waitFor();
  await button(page, "Bars").tap();
  await page.getByRole("dialog", { name: "Bar settings" }).waitFor();
  assert.equal(await button(page, "Save bars").isDisabled(), true);
  await button(page, "Cancel").tap();
  assert.equal(await grid(page).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.state.lyrics), []);
  assert.equal(await page.evaluate(() => window.state.shared), undefined);
  assert.equal(
    await page.evaluate(() =>
      JSON.stringify(localStorage).includes("Local cue"),
    ),
    false,
  );
});
