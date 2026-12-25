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
        const connected = () => sessionStorage.getItem("connected") === "true";
        function save(value) {
          if (value !== "valid-fixture") throw Error("Genius rejected access");
          sessionStorage.setItem("connected", "true");
          return true;
        }
        window.__TAURI_INTERNALS__ = {
          invoke: async (cmd, args) => {
            if (cmd === "has_token") return connected();
            if (cmd === "open_genius") window.opened = args.url;
            if (cmd === "set_secret") return save(args.value);
            return null;
          },
        };
        if (location.pathname.endsWith("/phone.html"))
          window.LinerAndroid = {
            request: (id, name, arg) => {
              let result;
              try {
                result = name === "connected" ? connected() : save(arg);
              } catch (e) {
                result = e.message;
              }
              queueMicrotask(() => window.linerReply(id, result));
            },
            open: (url) => (window.opened = url),
          };
      });
      await page.goto(server.resolvedUrls.local[0] + path);
      const guide = page.getByRole("dialog", { name: "Liner setup" });
      const click = async (name) =>
        guide.getByRole("button", { name, exact: true }).click();
      await guide.waitFor();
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
      await page.reload();
      await page.getByRole("button", { name: "Settings" }).click();
      await page.getByText("Setup guide", { exact: true }).click();
      await click("Set up Genius");
      await page
        .context()
        .grantPermissions(["clipboard-write", "clipboard-read"]);
      await click("Copy App website");
      await guide.getByText("Copied").waitFor();
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        "https://github.com/pbjorklund/liner",
      );
      await click("Open Genius API Clients");
      assert.equal(
        await page.evaluate(() => window.opened),
        "https://genius.com/api-clients",
      );
      await click("Paste token");
      const input = guide.getByLabel("Client access token");
      assert.equal(await input.getAttribute("type"), "password");
      await input.fill("bad-fixture");
      await click("Check and save");
      await guide.getByRole("alert").waitFor();
      assert.equal(await input.inputValue(), "bad-fixture");
      await input.fill("valid-fixture");
      await click("Check and save");
      await guide.getByText("Genius connected").waitFor();
      assert.ok(
        !JSON.stringify(await page.evaluate(() => localStorage)).includes(
          "valid-fixture",
        ),
      );
      await click("Start reading");
      await guide.waitFor({ state: "hidden" });
      await page.evaluate(() => localStorage.removeItem("liner.guide.seen"));
      await page.reload();
      await page.waitForFunction(
        () => localStorage.getItem("liner.guide.seen") === "1",
      );
      assert.equal(await guide.count(), 0);
    },
  );
