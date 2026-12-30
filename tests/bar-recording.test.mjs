import test from "node:test";
import assert from "node:assert/strict";
import { reader, attachLyrics } from "./bar-fixture.mjs";
import { drums, wav } from "./beat-fixture.mjs";

const source = [
  "[bpm:120]",
  "[meter:4/4]",
  "[00:00.110]<00:00.110>pa<00:00.420>per <00:01.310>sky",
  "[00:04.110]Cold glow",
  "[00:09.610]<00:09.610>Hold<00:10.310>",
  "[00:10.110]<00:10.110>night <00:10.735>train<00:11.360>",
  "[00:11.360][Instrumental]",
  "[00:17.610]Last stop",
].join("\n");
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function open(page, name) {
  if (!page.url().endsWith("phone.html"))
    await page.getByText("Track options", { exact: true }).click();
  await button(page, name).click();
}
async function pick(page, file) {
  const choose = page.waitForEvent("filechooser");
  await button(page, "Choose audio file").click();
  const picker = await choose;
  assert.equal(picker.isMultiple(), false);
  assert.equal(await picker.element().getAttribute("accept"), "audio/*");
  await picker.setFiles(file);
  assert.equal(await page.getByLabel("Local recording").inputValue(), "");
}
const records = (page) =>
  page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => /^liner\.bars\.v1:[a-f0-9]{64}$/.test(key))
      .map(([, value]) => JSON.parse(value)),
  );
async function at(page, position, bpm, bar, beat, word) {
  await page.evaluate((ms) => (window.track.position = ms), position);
  const tempo = page.locator(".bar-tempo");
  await tempo.getByText(`${bpm} BPM`, { exact: true }).waitFor();
  await page
    .locator(`.measure[data-bar="${bar}"][aria-current] [data-pulse="${beat}"]`)
    .waitFor();
  if (word !== undefined)
    assert.equal(
      (await page.locator(".bar-hit[data-live]").allTextContents())
        .join("")
        .trim(),
      word,
    );
}
async function existingMap(page) {
  await open(page, "Edit bars");
  await page.getByText("Correct drift or change meter").click();
  await page.getByLabel("Time (ms)", { exact: true }).fill("2110");
  await button(page, "Add mark").click();
  await button(page, "Mark hits").click();
  await button(page, "Skip").click();
  await page.getByLabel("Start (ms)").fill("445");
  await button(page, "Set hit").click();
  await button(page, "Save bars").click();
  await page.locator(".bar-tempo").getByText("Custom").waitFor();
  const saved = await records(page);
  assert.deepEqual(saved[0].grid.anchors, [{ bar: 2, beat: 1, at: 2110 }]);
  assert.deepEqual(Object.values(saved[0].versions), [{ "0:2": { at: 445 } }]);
  return saved;
}
async function review(page, file) {
  await button(page, "Find beats").click();
  await pick(page, file);
  const table = page.getByRole("table", { name: "Proposed beat map" });
  await table.waitFor();
  assert.deepEqual(await table.locator("td").allTextContents(), [
    "1",
    "0:00.110",
    "120",
    "6",
    "0:10.110",
    "96",
  ]);
  assert.ok(await button(page, "Save bars").isDisabled());
  assert.equal(
    await page
      .getByRole("dialog")
      .evaluate((el) => el.scrollWidth > el.clientWidth),
    false,
  );
  await page.getByText(/including its marks/).waitFor();
}
async function restart(page, kind) {
  await page.reload();
  if (kind === "phone") await attachLyrics(page, source);
  await page.locator(".bar-tempo").getByText("Audio estimate").waitFor();
}

async function startPendingAnalysis(page, t) {
  // Hold the real module request until the editor is gone, so a fast host
  // cannot finish analysis before cancellation or a track change.
  let release;
  const pending = new Promise((resolve) => (release = resolve));
  t.after(() => release());
  await page.route("**/assets/beatWorker-*.js", async (route) => {
    await pending;
    await route.continue().catch(() => {});
  });
  await page.evaluate(() => {
    window.stopped = 0;
    const terminate = Worker.prototype.terminate;
    Worker.prototype.terminate = function () {
      window.stopped++;
      return terminate.call(this);
    };
  });
  const waiting = page.waitForRequest(/beatWorker-/);
  await pick(page, wav(drums([120, 96], { bars: 5, duration: 24000 })));
  await waiting;
  await button(page, "Stop analysis").waitFor();
  return async () => {
    await page.waitForFunction(() => window.stopped === 1);
    release();
  };
}

for (const kind of ["desktop", "phone"]) {
  test(`${kind}: a track change cancels pending analysis and leaves both recordings alone`, async (t) => {
    const page = await reader(t, kind, source);
    await open(page, "Bars");
    await page.locator(".bar-sheet").waitFor();
    const saved = await existingMap(page);
    await open(page, "Edit bars");
    await button(page, "Find beats").press("Enter");
    const finish = await startPendingAnalysis(page, t);
    const next = "[bpm:88]\n[00:00]Next";
    await page.evaluate((lyrics) => {
      if (!window.LinerAndroid) localStorage.setItem('liner:"other"', lyrics);
      Object.assign(window.track, {
        id: "other",
        title: "Next track",
        position: 0,
      });
    }, next);
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await finish();
    if (kind === "phone") {
      await page.getByLabel("Open lyrics · LRC or TXT").setInputFiles({
        name: "next.lrc",
        mimeType: "text/plain",
        buffer: Buffer.from(next),
      });
    }
    await at(page, 0, 88, 1, 1, "Next");
    await open(page, "Edit bars");
    assert.equal(await page.getByLabel("BPM · quarter").inputValue(), "88");
    assert.equal(
      await page.getByRole("table", { name: "Proposed beat map" }).count(),
      0,
    );
    await page.keyboard.press("Escape");
    assert.deepEqual(await records(page), saved);
    assert.deepEqual(await page.evaluate(() => window.seeks), []);
  });

  test(`${kind}: review a local recording without playback or uploads, undo, save, reopen and clear`, async (t) => {
    const page = await reader(t, kind, source);
    if (kind === "phone")
      await page.setViewportSize({ width: 320, height: 680 });
    await open(page, "Bars");
    await page.locator(".bar-sheet").waitFor();
    const saved = await existingMap(page);
    await open(page, "Edit bars");
    const requests = [];
    page.on("request", (r) =>
      requests.push([r.method(), new URL(r.url()).pathname]),
    );
    const rate = 44100;
    const file = wav(
      drums([120, 96], { rate, bars: 5, duration: 24000 }),
      rate,
    );
    await review(page, file);
    await button(page, "Replace beat map").click();
    await page.getByText(/estimated from a local recording/).waitFor();
    assert.deepEqual(await records(page), saved);
    await button(page, "Undo").click();
    await page.getByText("Correct drift or change meter").click();
    await page.getByText(/Bar 2, beat 1 at 2110 ms/).waitFor();
    await review(page, file);
    await button(page, "Replace beat map").click();
    await button(page, "Save bars").click();
    await page.locator(".bar-tempo").getByText("Audio estimate").waitFor();
    const [record] = await records(page);
    assert.deepEqual(record.versions, saved[0].versions);
    assert.equal(record.automatic, false);
    assert.equal(record.audio, true);
    assert.equal(record.grid.anchors[0].at, 10110);
    assert.ok(JSON.stringify(record).length < 1000);
    assert.equal(
      await page.evaluate(() =>
        JSON.stringify(localStorage).includes("private-fixture"),
      ),
      false,
    );
    assert.ok(requests.length > 0);
    for (const [method, path] of requests) {
      assert.equal(method, "GET");
      assert.match(path, /^\/assets\/beatWorker-[\w-]+\.js$/);
    }
    await restart(page, kind);
    await at(page, 10109, 120, 5, 4, "Hold");
    await at(page, 10110, 96, 6, 1, "Holdnight");
    await page.locator('.measure[data-bar="6"][data-sustain]').waitFor();
    await at(page, 10735, 96, 6, 2, "train");
    await at(page, 13235, 96, 7, 2, "");
    await at(page, 10109, 120, 5, 4, "Hold");
    await at(page, 445, 120, 1, 1, "per");
    assert.deepEqual(await page.evaluate(() => window.seeks), []);
    await open(page, "Edit bars");
    await button(page, "Use automatic timing").click();
    await button(page, "Cancel").click();
    assert.deepEqual(await records(page), [record]);
    if (kind === "desktop") {
      await button(page, "Settings").click();
      await button(page, "Disconnect").click();
      await page.getByText("Genius · Not connected").waitFor();
      assert.deepEqual(await records(page), [record]);
      await button(page, "Close").click();
    }
    await open(page, "Edit bars");
    page.once("dialog", (d) => d.accept());
    await button(page, "Reset track").click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.deepEqual(await records(page), []);
    await open(page, "Bars");
    await page.locator(".bar-tempo").getByText("From file or player").waitFor();
  });

  test(`${kind}: lyric changes, beat corrections and an explicit return to automatic timing`, async (t) => {
    const lines = Array.from({ length: 10 }, (_, i) => {
      const ms = i < 5 ? i * 2500 : 12500 + (i - 5) * 2000;
      return `[00:${(ms / 1000).toFixed(3).padStart(6, "0")}]${i === 5 ? "Turn" : "Back"}`;
    });
    const text = lines.join("\n");
    const page = await reader(t, kind, text);
    await open(page, "Bars");
    await page.locator(".bar-tempo").getByText("Estimated changes").waitFor();
    await at(page, 12499, 96, 5, 4);
    await at(page, 12500, 120, 6, 1, "Turn");
    await at(page, 2500, 96, 2, 1, "Back");
    await open(page, "Edit bars");
    await page
      .getByText(/Tempo changes estimated from lyric timestamps/)
      .waitFor();
    assert.ok(await button(page, "Half").isDisabled());
    await button(page, "Double").click();
    await page.getByText("Opening tempo: 192 BPM").waitFor();
    await button(page, "Save bars").click();
    await at(page, 12500, 240, 11, 1, "Turn");
    await page.reload();
    if (kind === "phone") await attachLyrics(page, text);
    await page.locator(".bar-tempo").getByText("Custom").waitFor();
    await at(page, 12500, 240, 11, 1, "Turn");
    await open(page, "Edit bars");
    await button(page, "Remove all marks").click();
    await page.getByLabel("BPM · quarter").fill("88");
    await button(page, "Save bars").click();
    await page.locator(".bar-tempo").getByText("88 BPM").waitFor();
    await open(page, "Edit bars");
    await button(page, "Use automatic timing").click();
    await button(page, "Save bars").click();
    await at(page, 12500, 120, 6, 1, "Turn");
    assert.deepEqual(await page.evaluate(() => window.seeks), []);
  });
}

test("a corrupt file, different edit, silence or cancelled analysis cannot replace a saved map", async (t) => {
  const page = await reader(t, "desktop", source);
  await open(page, "Bars");
  await page.locator(".bar-sheet").waitFor();
  const saved = await existingMap(page);
  await open(page, "Edit bars");
  await button(page, "Find beats").click();
  for (const [file, message] of [
    [{ ...wav(new Float32Array()), buffer: Buffer.from("bad") }, /Can't read/],
    [wav(drums([90], { bars: 4 })), /lengths don't match/],
    [wav(new Float32Array(24000 * 16)), /No clear beat/],
  ]) {
    await pick(page, file);
    await page.getByRole("alert").filter({ hasText: message }).waitFor();
    assert.equal(await button(page, "Replace beat map").count(), 0);
    assert.deepEqual(await records(page), saved);
  }
  const finish = await startPendingAnalysis(page, t);
  await button(page, "Stop analysis").click();
  await finish();
  await page.getByText("Correct drift or change meter").waitFor();
  await button(page, "Cancel").click();
  assert.deepEqual(await records(page), saved);
  assert.deepEqual(await page.evaluate(() => window.seeks), []);
});
