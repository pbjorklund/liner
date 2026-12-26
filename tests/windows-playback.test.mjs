import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";

const app = "windows:" + "a".repeat(64);
const second = "windows:" + "b".repeat(64);
async function open(t, denied = false) {
  const server = await readerServer(t, false);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    reducedMotion: "reduce",
    viewport: { width: 980, height: 700 },
  });
  page.setDefaultTimeout(5000);
  await page.addInitScript(
    ({ app, second, denied }) => {
      localStorage.setItem("liner.guide.seen", "1");
      window.linerWindows = true;
      window.calls = [];
      window.track = {
        player: app,
        source: "Edge",
        id: "",
        title: "Half Past Two",
        artist: "North Loop",
        album: "Night Service",
        playing: true,
        position: 500,
        positionKnown: true,
        duration: 91000,
        session: null,
        seekKey: "one",
      };
      function poll(player) {
        if (denied) throw Error("Windows denied access to media sessions.");
        if (player && window.track?.player !== player) return null;
        return structuredClone(window.track);
      }
      function genius(args) {
        if (args.query)
          return [{ id: 15, title: "Half Past Two", artist: "North Loop" }];
        if (args.song)
          return [{ id: 42, fragment: "Platform", body: "Arrival note" }];
        return {};
      }
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          window.calls.push([cmd, args]);
          switch (cmd) {
            case "playback":
              return poll(args.player);
            case "players":
              return [
                { label: "Edge", name: app },
                { label: "Spotify", name: second },
              ];
            case "session_art":
              if (args.seekKey === "one")
                return new Promise((resolve) => (window.finish = resolve));
              return null;
            case "lrclib":
              return {
                id: 27,
                syncedLyrics: "[00:00]Gate\nPlatform\n[00:33]Exit",
              };
            case "has_token":
              return !denied;
            case "genius":
              return genius(args);
            case "seek":
              if (args.seekKey === "one")
                throw Error("The player cannot seek in this track.");
              return null;
            default:
              return null;
          }
        },
      };
    },
    { app, second, denied },
  );
  await page.goto(server.resolvedUrls.local[0]);
  return page;
}

test("Windows follows the session, preserves an app override, and ignores stale art", async (t) => {
  const page = await open(t);
  const current = page.locator(".line[aria-current]");
  await page.getByText("Arrival note").waitFor();
  assert.equal(await current.innerText(), "Gate");
  assert.equal(await page.locator(".line").count(), 3);
  assert.equal(await page.getByRole("button", { name: "Platform" }).count(), 0);
  await page.getByRole("button", { name: "Exit", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "cannot seek" }).waitFor();
  assert.deepEqual(
    await page.evaluate(() => window.calls.find(([cmd]) => cmd === "seek")[1]),
    { player: app, seekKey: "one", positionMs: 33000 },
  );
  await page.evaluate(() =>
    Object.assign(window.track, { position: 34000, playing: false }),
  );
  await page.getByText("Paused · Edge").waitFor();
  assert.equal(await current.innerText(), "Exit");
  await page.evaluate(
    (second) =>
      Object.assign(window.track, {
        player: second,
        source: "Spotify",
        title: "Westbound",
        seekKey: "two",
        positionKnown: false,
        playing: true,
      }),
    second,
  );
  await page.getByRole("heading", { name: "Westbound" }).waitFor();
  await page.getByText("Playback position unavailable").waitFor();
  await page.evaluate(() => window.finish("data:image/png;base64,AAAA"));
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  assert.equal(await page.locator(".show-art").count(), 0);
  const source = page.getByLabel("Playback source");
  await source.selectOption(app);
  assert.deepEqual(await source.locator("option").allTextContents(), [
    "Whatever is playing",
    "Edge",
    "Spotify",
  ]);
  assert.equal(await page.getByText("Connect folder").count(), 0);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByText(/Waiting for Edge/).waitFor();
  await page.reload();
  await page.getByText("Playing · Edge").waitFor();
  const calls = await page.evaluate(() => window.calls);
  assert.equal(calls.find(([cmd]) => cmd === "playback")[1].player, app);
  assert.ok(
    !calls.some(([cmd]) =>
      ["theme", "library_folder", "title_bar"].includes(cmd),
    ),
  );
  await page.evaluate(() => (window.track = null));
  await page.getByText(/Waiting for Edge/).waitFor();
});

test("the standalone reader stays one click away when Windows declines access", async (t) => {
  const page = await open(t, true);
  await page.getByText(/Windows denied access/).waitFor();
  await page.getByRole("button", { name: "Reader", exact: true }).click();
  await page.getByLabel("Open lyrics · LRC or TXT").setInputFiles({
    name: "local.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Local reading"),
  });
  await page.getByText("Local reading").waitFor();
  assert.equal(
    await page.evaluate(() => window.calls.some(([cmd]) => cmd === "playback")),
    false,
  );
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await page.getByText(/Windows denied access/).waitFor();
});
