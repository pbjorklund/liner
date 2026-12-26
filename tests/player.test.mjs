import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";

const SPOTIFY = "org.mpris.MediaPlayer2.com.spotify.Client";
const SONE = "org.mpris.MediaPlayer2.io.github.lullabyX.sone";

test("Liner follows whatever is playing and asks for no setup", async (t) => {
  const server = await readerServer(t, false);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const context = await browser.newContext({ reducedMotion: "reduce" });
  t.after(() => context.close());
  const open = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.addInitScript(
      ({ spotify, sone }) => {
        localStorage.setItem(
          'liner:["Fixture","Liner fixture"]',
          "[00:00]Line one\n[00:05]Line two",
        );
        window.calls = [];
        window.seeks = [];
        window.playing = spotify;
        function playing(player) {
          if (!window.playing || (player !== null && player !== window.playing))
            return null;
          const isSone = window.playing === sone;
          return {
            id: "",
            title: "Liner fixture",
            artist: "Fixture",
            album: "",
            playing: true,
            position: 5,
            duration: 100000,
            player: window.playing,
            seekKey: isSone ? "sone-recording" : "spotify-recording",
            source: isSone ? "SONE" : "Spotify",
          };
        }
        window.__TAURI_INTERNALS__ = {
          invoke: async (cmd, args) => {
            window.calls.push([cmd, args?.player ?? null]);
            switch (cmd) {
              case "players":
                return [{ name: spotify, label: "Spotify" }];
              case "playback":
                return playing(args.player);
              case "seek":
                window.seeks.push(args);
                return null;
              case "has_token":
                return false;
              default:
                return null;
            }
          },
        };
      },
      { spotify: SPOTIFY, sone: SONE },
    );
    await page.goto(server.resolvedUrls.local[0]);
    return page;
  };
  const mast = (page, text) =>
    page.locator(".mast").filter({ hasText: text }).waitFor();

  const page = await open();
  const guide = page.getByRole("dialog", { name: "Liner setup" });
  await guide.getByRole("button", { name: "Skip for now" }).click();
  await guide.waitFor({ state: "hidden" });
  await mast(page, "Playing · Spotify");
  assert.deepEqual(
    (await page.evaluate(() => window.calls))
      .filter(([c]) => c === "playback")
      .pop(),
    ["playback", null],
    "the default needs no choice",
  );
  assert.equal(
    await page.evaluate(() => localStorage.getItem("liner.player")),
    null,
  );

  // Another player starts: Liner follows it and seeks there.
  await page.evaluate((sone) => (window.playing = sone), SONE);
  await mast(page, "Playing · SONE");
  await page.getByRole("button", { name: "Line one", exact: true }).click();
  await page.waitForFunction(() => window.seeks.length > 0);
  assert.deepEqual(
    await page.evaluate(() => window.seeks.at(-1)),
    { player: SONE, seekKey: "sone-recording", positionMs: 0 },
    "seek goes to the player and recording that are playing",
  );

  // Everything stops: Liner says so and keeps no player.
  await page.evaluate(() => (window.playing = null));
  await mast(page, "Waiting");
  await page
    .getByText("Nothing is playing. Start a track in any player.")
    .waitFor();

  // The override stays available for people who want one player only.
  await page.evaluate((spotify) => (window.playing = spotify), SPOTIFY);
  await mast(page, "Playing · Spotify");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Playback source").selectOption(SONE);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.locator(".sheet").waitFor({ state: "detached" });
  await page.getByText("Waiting for SONE. Start a track to connect.").waitFor();
  assert.equal(
    (await page.evaluate(() => window.calls))
      .filter(([c]) => c === "playback")
      .pop()[1],
    SONE,
  );
  await page.close();

  const again = await open();
  await again
    .getByText("Waiting for SONE. Start a track to connect.")
    .waitFor();
  await again.getByRole("button", { name: "Settings", exact: true }).click();
  await again.getByLabel("Playback source").selectOption("");
  await again.getByRole("button", { name: "Close", exact: true }).click();
  await again.locator(".sheet").waitFor({ state: "detached" });
  await mast(again, "Playing · Spotify");
  await again.close();
});
