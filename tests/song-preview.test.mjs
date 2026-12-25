import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

test("song preview offers full text only when content is hidden", async (t) => {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 980, height: 740 } });
  page.setDefaultTimeout(4500);
  await page.addInitScript(() => {
    const track = {
      id: "1",
      artist: "Fixture",
      title: "Markers",
      album: "Example",
      date: "2004-02-24T00:00:00Z",
      playing: false,
      position: 1200,
      duration: 8000,
    };
    localStorage.setItem('liner:"1"', "[00:01]First marker");
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "playback") return track;
        if (cmd === "has_token") return true;
        if (cmd === "genius" && args.query) return [{ ...track, id: 1 }];
        if (cmd === "genius" && args.overview)
          return {
            date: localStorage.getItem("songDate"),
            description:
              localStorage.getItem("description") ?? "Short summary.",
          };
        if (cmd === "genius") return [];
        return null;
      },
    };
  });
  await page.goto(server.resolvedUrls.local[0]);
  const more = page.getByRole("button", { name: "Read more" });
  const dialog = page.getByRole("dialog", { name: "About the song" });
  await page.locator(".song-preview").waitFor();
  assert.equal(await more.count(), 0);
  assert.equal(
    await page.locator(".song .release-date").innerText(),
    "24 Feb 2004",
  );
  await page.evaluate(() => localStorage.setItem("songDate", "1999"));
  for (const body of [
    "Opening paragraph.\n\nSecond paragraph.\n\nFinal paragraph.",
    "An extended single paragraph. ".repeat(22).trim(),
  ]) {
    await page.evaluate(
      (value) => localStorage.setItem("description", value),
      body,
    );
    await page.reload();
    await more.click();
    assert.equal(await dialog.locator(".body").textContent(), body);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(
      await more.evaluate((el) => document.activeElement === el),
      true,
    );
  }
  await page.setViewportSize({ width: 390, height: 700 });
  await page.locator(".continuous").waitFor();
  assert.equal(await page.locator(".song .release-date").innerText(), "1999");
  await more.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 980, height: 740 });
  await more.waitFor();
});
