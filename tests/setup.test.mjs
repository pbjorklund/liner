import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import { readerServer } from "./reader-server.mjs";

for (const [client, path, preview] of [
  ["Linux", "", "follow"],
  ["Android", "phone.html", "android"],
  ["standalone desktop", "reader.html", "reader"],
])
  test(
    "First run on " + client + ": tour, skip, reopen, connect and restart",
    async (t) => {
      const phone = client === "Android";
      const server = await readerServer(t, phone);
      const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
      });
      t.after(() => browser.close());
      const page = await browser.newPage({
        viewport: phone
          ? { width: 360, height: 720 }
          : { width: 1080, height: 840 },
      });
      page.setDefaultTimeout(4500);
      await page.addInitScript(() => {
        window.starts = 0;
        const track = {
          id: "one",
          title: "Stations",
          artist: "Fixture",
          album: "Demo",
          duration: 60000,
          position: 1000,
          playing: false,
        };
        const song = { ...track, id: 1, url: "https://genius.com/stations" };
        const data = {
          search: [song],
          song: {
            description: "About the station",
            albumId: 8,
            albumName: "Demo",
          },
          album: { description: "About the record", name: "Demo" },
          notes: [
            {
              id: 2,
              fragment: "Gate",
              body: "Platform history",
              author: "Reader",
            },
          ],
          lyrics: { syncedLyrics: "[00:00]Gate", id: 50 },
        };
        function signIn() {
          window.starts++;
          if (window.starts === 1)
            return new Promise((resolve, reject) => {
              window.stopSignIn = () => reject(Error("Sign-in cancelled."));
            });
          if (window.starts === 2 && !sessionStorage.connected)
            throw Error("Too many sign-in requests. Try again later.");
          sessionStorage.connected = "yes";
          return true;
        }
        function lookup(args) {
          if (args.query) return "search";
          if (args.overview) return "song";
          return args.album ? "album" : "notes";
        }
        async function command(name) {
          switch (name) {
            case "sign_in_ready":
              if (sessionStorage.checking)
                return new Promise((resolve) => {
                  window.finishCheck = () => resolve(true);
                });
              return !sessionStorage.unavailable;
            case "connected":
              return sessionStorage.connected === "yes";
            case "cancel_sign_in":
              window.stopSignIn?.();
              return true;
            case "sign_in":
              return signIn();
            case "save":
              throw Error("Token entry should not be used");
            case "playback":
              return structuredClone(track);
            default:
              return data[name] ?? null;
          }
        }
        window.__TAURI_INTERNALS__ = {
          invoke: (cmd, args) => {
            if (cmd === "has_token") return command("connected");
            if (cmd === "lrclib") return command("lyrics");
            if (cmd === "genius") return command(lookup(args));
            return command(cmd);
          },
        };
        if (location.pathname.endsWith("/phone.html"))
          window.LinerAndroid = {
            request: async (id, name) => {
              try {
                window.linerReply(id, await command(name));
              } catch (e) {
                window.linerReply(id, e.message);
              }
            },
          };
      });
      await page.goto(server.resolvedUrls.local[0] + path);
      const guide = page.getByRole("dialog", { name: "Liner setup" });
      const click = async (name) =>
        guide.getByRole("button", { name, exact: true }).click();
      await guide.waitFor();
      await guide
        .getByRole("button", { name: "Sign in with Genius" })
        .waitFor();
      await guide.getByText(/searching Genius for "Liner"/).waitFor();
      assert.equal(await page.evaluate(() => window.starts), 0);
      await guide.locator(".tour-preview img").evaluate((img) => img.decode());
      const url = await guide
        .locator(".tour-preview img")
        .evaluate((img) => img.src);
      const image = await page.request.get(url);
      assert.ok(image.ok());
      assert.ok(
        (await image.body()).equals(
          await readFile("docs/screenshots/" + preview + ".png"),
        ),
      );
      assert.ok(
        await guide.evaluate((el) => el.scrollWidth === el.clientWidth),
      );
      await click("Next screenshot");
      await guide
        .getByText(path ? "Choose how much to read" : "Keep your place")
        .waitFor();
      await click("Enlarge screenshot");
      await page.getByRole("dialog", { name: "Screenshot" }).waitFor();
      await page.keyboard.press("Escape");
      await click("Skip for now");
      await guide.waitFor({ state: "hidden" });
      await page.evaluate(() => (sessionStorage.checking = "yes"));
      await page.reload();
      const settings = page.getByRole("button", {
        name: "Settings",
        exact: true,
      });
      await settings.click();
      await page.getByText("Checking browser sign-in…").waitFor();
      assert.equal(await page.getByText(/sign-in is unavailable/).count(), 0);
      await page.evaluate(() => {
        sessionStorage.removeItem("checking");
        window.finishCheck();
      });
      await page.getByRole("button", { name: "Sign in with Genius" }).waitFor();
      await page.getByText(/Cloudflare exchanges a one-time code/).waitFor();
      assert.equal(await page.evaluate(() => window.starts), 0);
      await page.getByText("Setup guide", { exact: true }).click();
      await guide.getByText(/Cloudflare exchanges a one-time code/).waitFor();
      assert.equal(await guide.locator("input").count(), 0);
      await click("Sign in with Genius");
      await click("Cancel sign-in");
      await guide.getByRole("alert").filter({ hasText: "cancelled" }).waitFor();
      await click("Sign in with Genius");
      await guide.getByRole("alert").filter({ hasText: "Too many" }).waitFor();
      await click("Sign in with Genius");
      await guide.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => window.starts), 3);
      assert.equal(
        await page.evaluate(() =>
          Object.keys(localStorage).some((k) =>
            /token|secret|proof|verifier/i.test(k),
          ),
        ),
        false,
      );
      assert.equal(
        await page.getByRole("button", { name: "Start reading" }).count(),
        0,
      );
      await page.evaluate(() => localStorage.removeItem("liner.guide.seen"));
      await page.reload();
      await page.waitForFunction(
        () => localStorage.getItem("liner.guide.seen") === "1",
      );
      assert.equal(await guide.count(), 0);
      if (path) {
        await page.getByRole("searchbox").fill("Stations");
        await page.getByRole("button", { name: "Search", exact: true }).click();
        await page.getByRole("button", { name: "Stations · Fixture" }).click();
      }
      await page
        .getByText("Platform history", { exact: true })
        .first()
        .waitFor();
      await page
        .getByText("About the station", { exact: true })
        .first()
        .waitFor();
      await page.getByRole("button", { name: "About the album" }).click();
      await page.getByRole("dialog").getByText("About the record").waitFor();
      await page.keyboard.press("Escape");
      await settings.click();
      const reconnect = page.getByRole("button", { name: "Reconnect Genius" });
      await reconnect.click();
      await page.getByRole("button", { name: "Cancel sign-in" }).click();
      await page.getByText("Genius · Connected", { exact: true }).waitFor();
      await page
        .getByRole("alert")
        .filter({ hasText: /cancelled/ })
        .waitFor();
      await reconnect.click();
      await reconnect.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => window.starts), 2);
      await page.evaluate(() => {
        sessionStorage.removeItem("connected");
        sessionStorage.unavailable = "yes";
        localStorage.removeItem("liner.guide.seen");
      });
      await page.reload();
      await guide
        .getByText("Browser sign-in is unavailable in this build.")
        .waitFor();
      assert.equal(
        await guide
          .getByRole("button", { name: "Sign in with Genius" })
          .count(),
        0,
      );
      assert.equal(await guide.getByText(/Cloudflare/).count(), 0);
      await click("Use an existing token");
      const token = page.getByLabel("Genius client access token");
      await token.waitFor();
      await token.fill("example-only");
      await page.locator(".existing-token summary").click();
      await page.waitForFunction(
        () => document.querySelector(".existing-token input").value === "",
      );
      assert.equal(await page.evaluate(() => window.starts), 0);
    },
  );
