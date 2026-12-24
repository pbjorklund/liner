// Capture the built clients with local data instead of a keyring, network or player.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { preview } from "vite";

const input = process.argv[2];
if (!input)
  throw Error("Usage: node scripts/shot.mjs /path/to/fixture.json [cover.jpg]");
const fixture = JSON.parse(await readFile(input, "utf8"));
if (process.argv[3])
  fixture.track.art =
    "data:image/jpeg;base64," +
    (await readFile(process.argv[3])).toString("base64");
const out = "docs/screenshots";
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
});
async function capture(dir, viewport, run) {
  const server = await preview({
    build: { outDir: dir },
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  const page = await browser.newPage({
    viewport,
    deviceScaleFactor: viewport.width < 700 ? 2 : 1,
    reducedMotion: "reduce",
  });
  try {
    const origin = server.resolvedUrls.local[0];
    await page.route("**/*", (route) =>
      route.request().url().startsWith(origin)
        ? route.continue()
        : route.abort(),
    );
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(7500);
    await page.addInitScript((data) => {
      const { track, song, album, notes, lrc } = data;
      const hits = [
        {
          id: 1,
          title: track.title,
          artist: track.artist.split(", ")[0],
          url: "https://genius.com/",
        },
      ];
      song.cover = track.art;
      const replies = { connected: true, search: hits, song, album, notes };
      window.LinerAndroid = {
        request: (id, name) =>
          queueMicrotask(() => window.linerReply(id, replies[name])),
      };
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          switch (cmd) {
            case "artwork":
              return data.artwork?.[args.action] ?? null;
            case "theme":
              return {};
            case "title_bar":
              return "auto";
            case "playback":
              return structuredClone(track);
            case "has_token":
              return true;
            case "lrclib":
              return { syncedLyrics: lrc };
            case "genius":
              return args.query
                ? hits
                : args.overview
                  ? song
                  : args.album
                    ? album
                    : notes;
            case "library_folder":
              return null;
            default:
              throw Error("Unexpected command: " + cmd);
          }
        },
      };
    }, fixture);
    async function shot(name) {
      await page.mouse.move(0, 0);
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((img) => img.decode()));
      });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.screenshot({
        path: out + "/" + name + ".png",
        animations: "disabled",
      });
    }
    await run(page, origin, shot);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
    await server.close();
  }
}
try {
  await capture(
    "dist",
    { width: 1440, height: 900 },
    async (page, url, shot) => {
      await page.goto(url);
      await page.locator(".note[aria-current]").first().waitFor();
      await page
        .locator(".footnote-link path[d]")
        .waitFor({ state: "attached" });
      await shot("follow");
      if (fixture.track.art) {
        await page.getByRole("button", { name: "View album artwork" }).click();
        await page.getByRole("dialog", { name: "Album artwork" }).waitFor();
        if (fixture.artwork?.images?.images?.length)
          await page.getByText("Cover Art Archive", { exact: true }).waitFor();
        await shot("artwork");
        await page.keyboard.press("Escape");
      }
      const earlier = page.locator(".passage-mark:not(.linked) button").first();
      await earlier.click();
      await page.locator(".note.pinned:not([aria-current])").waitFor();
      await shot("pin");
      await page.getByText("Resume live").click();
      await page.getByRole("button", { name: "About the album" }).click();
      await page
        .getByRole("dialog")
        .getByText(fixture.track.album, { exact: true })
        .waitFor();
      await shot("album");
      await page.keyboard.press("Escape");
      await page.locator(".options summary").click();
      await page.getByText("Earlier", { exact: true }).waitFor();
      await shot("options");
      await page.getByRole("button", { name: /All notes/ }).click();
      await page.locator(".single .notes").waitFor();
      await shot("notes");
      await page.getByRole("button", { name: "Settings" }).click();
      await page.getByText("Genius · Token saved").waitFor();
      await shot("settings");
    },
  );
  await capture(
    "android/build/web",
    { width: 412, height: 860 },
    async (page, url, shot) => {
      await page.goto(url + "phone.html");
      await page.locator("input[type=file]").setInputFiles({
        name: "excerpt.lrc",
        mimeType: "text/plain",
        buffer: Buffer.from(fixture.lrc),
      });
      await page.getByRole("searchbox").fill(fixture.track.title);
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await page.locator(".results button").click();
      await page.locator("details[open]").first().waitFor();
      await shot("android");
      await page.getByText("Collapse all").click();
      assert.equal(await page.locator("details[open]").count(), 0);
      await shot("android-collapsed");
    },
  );
} finally {
  await browser.close();
}
