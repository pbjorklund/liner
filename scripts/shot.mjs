// Capture the built clients with local data instead of a keyring, network or player.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { example, exampleCover } from "./screenshot-fixture.mjs";

const input = process.argv[2];
const fixture = input ? JSON.parse(await readFile(input, "utf8")) : example;
if (process.argv[3])
  fixture.track.art =
    "data:image/jpeg;base64," +
    (await readFile(process.argv[3])).toString("base64");
const out = "docs/screenshots";
const website = "site/screens";
const gallery = new Set(["follow", "pin", "artwork", "tv", "reader"]);
const taken = new Set();
await mkdir(website, { recursive: true });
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
      const replies = {
        connected: true,
        sign_in_ready: true,
        now_playing_enabled: true,
        now_playing: null,
        tracks: hits,
        search: hits,
        song,
        album,
        notes,
      };
      const settings = {
        players: [],
        genius_album_tracks: hits,
        theme: {},
        title_bar: "auto",
        tv_fullscreen: false,
        sign_in_ready: true,
      };
      if (location.pathname.endsWith("/phone.html"))
        window.LinerAndroid = {
          request: (id, name) =>
            queueMicrotask(() => window.linerReply(id, replies[name])),
        };
      function genius(args) {
        if (args.query) return hits;
        if (args.overview) return song;
        return args.album ? album : notes;
      }
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          if (Object.hasOwn(settings, cmd)) return settings[cmd];
          switch (cmd) {
            case "artwork":
              return data.artwork?.[args.action] ?? null;
            case "playback":
              return structuredClone(track);
            case "has_token":
              return location.hash !== "#setup";
            case "lrclib":
              return { syncedLyrics: lrc };
            case "genius":
              return genius(args);
            case "library_folder":
              return null;
            default:
              throw Error("Unexpected command: " + cmd);
          }
        },
      };
    }, fixture);
    async function shot(name) {
      if (process.env.LINER_SHOT && name !== process.env.LINER_SHOT) return;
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
      const file = out + "/" + name + ".png";
      await page.screenshot({ path: file, animations: "disabled" });
      if (gallery.has(name))
        execFileSync("magick", [
          file,
          "-strip",
          "-quality",
          "92",
          website + "/" + name + ".webp",
        ]);
      taken.add(name);
    }
    await run(page, origin, shot);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
    await server.close();
  }
}
async function selectSong(page, url) {
  await page.goto(url);
  await page.locator("input[type=file]").setInputFiles({
    name: "excerpt.lrc",
    mimeType: "text/plain",
    buffer: Buffer.from(fixture.lrc),
  });
  await page.getByRole("searchbox").fill(fixture.track.title);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.locator(".results button").click();
  await page.locator("details[open]").first().waitFor();

  await page.getByText(fixture.song.description, { exact: true }).waitFor();
}
try {
  if (!input && !fixture.track.art)
    fixture.track.art = await exampleCover(browser);
  await capture(
    "dist",
    { width: 1440, height: 900 },
    async (page, url, shot) => {
      await page.goto(url);
      await page.locator(".note[aria-current]").first().waitFor();
      await page
        .locator(".footnote-link path[d]")
        .waitFor({ state: "attached" });
      await page.locator(".song-preview").waitFor();
      await page.locator(".row.live").waitFor();
      if (fixture.notes.some((n) => n.votes != null))
        await page.locator(".annotation-score").first().waitFor();
      if (!input) {
        for (const selector of [
          ".low",
          ".flat",
          ".high",
          ".annotation-state",
        ]) {
          const box = await page
            .locator(".note " + selector)
            .first()
            .boundingBox();
          assert.ok(box && box.y > 0 && box.y + box.height < 900, selector);
        }
      }
      await shot("follow");
      if (fixture.track.art) {
        await page.getByRole("button", { name: "View album artwork" }).click();
        await page.getByRole("dialog", { name: "Album artwork" }).waitFor();
        if (fixture.artwork?.images?.images?.length)
          await page.getByText("Cover Art Archive", { exact: true }).waitFor();
        await shot("artwork");
        await page.keyboard.press("Escape");
      }
      const earlier = page
        .locator(".passage-mark:has(~ .passage-mark.linked) button")
        .last();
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
      await page.getByRole("button", { name: "Inline", exact: true }).click();
      await page.locator(".live-document .row.live").waitFor();
      await shot("inline");
      await page.locator(".options summary").click();
      await page
        .getByRole("button", { name: "Two columns", exact: true })
        .click();
      await page.locator(".options summary").click();
      await page.getByRole("button", { name: /All notes/ }).click();
      await page.locator(".single .notes").waitFor();
      await shot("notes");
      await page.getByRole("button", { name: "Settings" }).click();
      await page.getByText("Genius · Connected").waitFor();
      await page.getByRole("button", { name: "Clear saved songs" }).waitFor();
      assert.equal(
        await page.locator(".sheet [role=status],.sheet [role=alert]").count(),
        0,
      );
      await shot("settings");
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.getByRole("button", { name: "Enter TV mode" }).click();
      await page.locator(".tv-lyrics [aria-current]").waitFor();
      await page.locator(".tv-notes .annotation-body").waitFor();
      await shot("tv");
    },
  );
  await capture(
    "dist",
    { width: 1440, height: 900 },
    async (page, url, shot) => {
      await page.goto(url + "#setup");
      await page.getByRole("button", { name: "Sign in with Genius" }).waitFor();
      await page.locator(".tour-preview img").evaluate((img) => img.decode());
      await shot("setup");
    },
  );
  await capture(
    "dist",
    { width: 1440, height: 900 },
    async (page, url, shot) => {
      await selectSong(page, url + "reader.html");
      await shot("reader");
      await page.getByText("Collapse all").click();
      assert.equal(await page.locator("details[open]").count(), 0);
      await shot("reader-collapsed");
    },
  );
  await capture(
    "android/build/web",
    { width: 412, height: 860 },
    async (page, url, shot) => {
      await selectSong(page, url + "phone.html");
      await shot("android");
      await page.getByText("Collapse all").click();
      assert.equal(await page.locator("details[open]").count(), 0);
      await shot("android-collapsed");
    },
  );
  assert.ok(taken.size, "No screenshot matched LINER_SHOT");
  console.log("Captured: " + [...taken].join(", "));
} finally {
  await browser.close();
}
