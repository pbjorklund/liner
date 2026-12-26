import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { largeCover, scanPages, releases } from "../src/artwork.ts";

const id = "b88edf3d-7a88-4d1e-b51b-50022fde5708";
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

test("enlarge only TIDAL covers and reject unexpected scan origins", async () => {
  assert.equal(
    largeCover("https://resources.tidal.com/images/one/320x320.jpg"),
    "https://resources.tidal.com/images/one/1280x1280.jpg",
  );
  assert.equal(
    largeCover("https://example.org/320x320.jpg"),
    "https://example.org/320x320.jpg",
  );
  assert.deepEqual(
    scanPages({
      images: [{ image: "https://example.org/scan.jpg", approved: true }],
    }),
    [],
  );
  assert.deepEqual(
    await releases(
      async () => ({ "release-groups": [{ title: "Other" }] }),
      "Fixture",
      "Album",
    ),
    [],
  );
});
test("a busy edition service still leaves the identified releases selectable", async () => {
  const group = {
    title: "Album",
    id,
    "artist-credit": [{ name: "Fixture" }],
    releases: [{ title: "Album", id }],
  };
  const result = await releases(
    async (action) => {
      if (action === "groups") return { "release-groups": [group] };
      throw Error("HTTP 503");
    },
    "Fixture",
    "Album",
  );
  assert.equal(result[0].id, id);
});
test("open, zoom, change pressing, page through scans, load a release link and close", async (t) => {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4500);
  const base = server.resolvedUrls.local[0];
  const images = new Set();
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(base)) return route.continue();
    if (route.request().resourceType() !== "image") return route.abort();
    images.add(url);
    return route.fulfill({ contentType: "image/png", body: pixel });
  });
  await page.addInitScript((id) => {
    localStorage.setItem("liner.guide.seen", "1");
    window.calls = [];
    const editions = ["CD", "12 inch Vinyl"].map((format, i) => ({
      id: i ? id : "cd",
      media: [{ format }],
      "cover-art-archive": { count: 2 },
    }));
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "playback")
          return {
            title: "Song",
            artist: "Fixture",
            album: "Album",
            duration: 10000,
            position: 0,
            id: "1",
            art: "https://resources.tidal.com/images/one/320x320.jpg",
          };
        if (cmd !== "artwork") return null;
        window.calls.push(args.action);
        if (args.action === "groups")
          return {
            "release-groups": [
              { id, title: "Album", "artist-credit": [{ name: "Fixture" }] },
            ],
          };
        if (args.action === "editions") return { releases: editions };
        return {
          images: [
            {
              types: [args.value === id ? "Booklet" : "Back"],
              approved: true,
              image: `http://coverartarchive.org/release/${id}/1.jpg`,
            },
          ],
        };
      },
    };
  }, id);
  await page.goto(base);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.locator(".show-art").waitFor();
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await click("View album artwork");
  await page.getByText("Cover Art Archive").waitFor();
  const cover = page.locator(".picture img");
  await cover.evaluate((img) => img.decode());
  const fullSize = "https://resources.tidal.com/images/one/1280x1280.jpg";
  assert.ok(images.has(fullSize));
  assert.equal(await cover.getAttribute("src"), fullSize);
  await click("Actual size");
  await click("Fit to window");
  await page.keyboard.press("ArrowRight");
  await page.getByText("2 / 2 · Booklet").waitFor();
  await page.keyboard.press("ArrowLeft");
  await page.getByText("1 / 2 · Cover").waitFor();
  await page.getByLabel("Physical edition").selectOption("cd");
  await page.getByText("Cover Art Archive").waitFor();
  await click("Next artwork");
  await page.getByText("2 / 2 · Back").waitFor();
  await click("Release link");
  await page
    .getByLabel("MusicBrainz release URL")
    .fill("https://musicbrainz.org/release/" + id);
  await click("Load");
  await page.getByText("Cover Art Archive").waitFor();
  await click("Next artwork");
  await page.getByText("2 / 2 · Booklet").waitFor();
  await page.locator(".gallery input[type=file]").setInputFiles(
    ["10.png", "2.png"].map((name) => ({
      name,
      mimeType: "image/png",
      buffer: pixel,
    })),
  );
  await page.getByText("2 / 4 · 2.png").waitFor();
  await click("Next artwork");
  await page.getByText("3 / 4 · 10.png").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("dialog").count(), 0);
});
