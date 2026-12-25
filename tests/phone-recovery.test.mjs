import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer, preview } from "vite";

// Exercise the packaged assets after an APK build, or the same entry point on desktop CI.
test("Android keeps local text offline, retires old songs and recovers after reconnecting", async (t) => {
  const local = { host: "127.0.0.1", port: 0, open: false };
  const server = process.env.LINER_TEST_APK
    ? await preview({
        configFile: false,
        build: { outDir: "android/build/web" },
        preview: local,
      })
    : await createServer({ server: local, logLevel: "error" });
  if ("listen" in server) await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 320, height: 680 },
    hasTouch: true,
    isMobile: true,
  });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    localStorage.setItem("liner.guide.seen", "1");
    const songs = ["Oak", "Pine"].map((title, i) => ({
      id: i + 1,
      title,
      artist: "Forest",
      url: "https://genius.com/",
    }));
    window.LinerAndroid = {
      request(id, action, value) {
        const reply = (result) =>
          queueMicrotask(() => window.linerReply(id, result));
        if (action === "connected")
          return reply(sessionStorage.getItem("account") === "yes");
        if (action === "save") {
          if (value && value !== "fixture")
            return reply("Genius rejected access. Check your token.");
          sessionStorage.setItem("account", value ? "yes" : "no");
          return reply(!!value);
        }
        if (window.offline)
          return reply("Could not reach Genius. Check your connection.");
        if (action === "search") return reply(value === "Forest" ? songs : []);
        const title = songs[Number(value) - 1].title;
        if (action === "song")
          return reply({
            description: title + " details",
            albumId: Number(value),
            albumName: title + " LP",
          });
        if (action === "album")
          return reply({ description: title + " album text" });
        if (action !== "notes") throw Error(action);
        const notes = [
          {
            id: Number(value),
            author: "Editor",
            body: title + " commentary",
            fragment: "Path",
          },
        ];
        if (value === "1") window.oldReply = () => reply(notes);
        else reply(notes);
      },
    };
  });
  await page.goto(server.resolvedUrls.local[0] + "phone.html");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const visible = (text) => page.getByText(text, { exact: true }).waitFor();
  await page.getByLabel("Open lyrics · LRC or TXT").setInputFiles({
    name: "forest.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Path\nBridge"),
  });
  await visible("Path");
  await click("Settings");
  const field = page.getByPlaceholder("Genius client access token");
  await field.fill("not-valid");
  await click("Save");
  await visible("Genius rejected access. Check your token.");
  await field.fill("fixture");
  await click("Save");
  const search = page.getByRole("searchbox");
  await search.fill("No recordings");
  await click("Search");
  await visible("No matches. Try the title and primary artist.");
  await search.fill("Forest");
  await click("Search");
  await click("Oak · Forest");
  await visible("Oak details");
  await click("← Search results");
  await page.evaluate(() => (window.offline = true));
  await click("Pine · Forest");
  await page
    .getByRole("alert")
    .filter({ hasText: "Could not reach Genius" })
    .waitFor();
  await visible("Path");
  await page.evaluate(() => (window.offline = false));
  await click("Retry");
  await visible("Pine commentary");
  await page.evaluate(() => window.oldReply());
  await click("About the album");
  await visible("Pine album text");
  await click("Close");
  assert.equal(await page.getByText(/Oak (details|commentary)/).count(), 0);
  for (const [width, height] of [
    [680, 320],
    [320, 680],
  ]) {
    await page.setViewportSize({ width, height });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    await visible("Pine commentary");
  }
  await click("Settings");
  await click("Disconnect");
  await visible("Path");
  assert.equal(await page.getByText("Pine commentary").count(), 0);
  await page.reload();
  await click("Settings");
  await field.waitFor();
  assert.equal(await page.getByRole("searchbox").count(), 0);
});
