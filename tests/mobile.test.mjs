import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "vite";

for (const client of ["Android", "Desktop"])
  test(
    client +
      " reader: local file, manual song search, inline passages and album",
    async (t) => {
      const server = await createServer({
        server: { host: "127.0.0.1", port: 0, open: false },
        logLevel: "error",
      });
      await server.listen();
      t.after(() => server.close());
      const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
      });
      t.after(() => browser.close());
      const page = await browser.newPage({
        viewport: { width: 375, height: 720 },
        hasTouch: true,
        isMobile: true,
      });
      page.setDefaultTimeout(4500);
      await page.addInitScript(() => {
        const result = {
          connected: true,
          search: [
            {
              id: 12,
              title: "Stations",
              artist: "Fixture",
              url: "https://genius.com/stations",
            },
          ],
          song: {
            description: "An example song description.",
            albumId: 3,
            albumName: "Field notes",
            cover:
              "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",

            date: "March 23, 2004",
          },
          album: { description: "An album description." },
          notes: [
            {
              id: 11,
              fragment: "Missing passage",
              body: "Unmatched annotation",
            },
            {
              id: 9,
              fragment: "West entrance",
              votes: -2,
              author: "Local historian",
              state: "accepted",
              body: "\nThe original entrance opened in 1909.\r\n  \r\n\n\nThe station reopened.\nA second line.\n",
            },
            {
              id: 10,
              fragment: "Platform five Departure hall",
              votes: 0,
              state: "pending",
              body: "Two passages share one explanation.",
            },
            {
              id: 12,
              fragment: "Ticket office",
              author: "Station owner",
              votes: 18,
              verified: true,
              state: "accepted",
              body: "The office moved in 1922.",
            },
          ],
        };
        if (location.pathname.endsWith("/reader.html")) {
          window.__TAURI_INTERNALS__ = {
            invoke: async (cmd, args) => {
              if (cmd === "has_token") return true;
              if (cmd === "open_genius") {
                window.opened = args.url;
                return;
              }
              if (cmd === "genius")
                return args.query
                  ? result.search
                  : args.overview
                    ? result.song
                    : args.album
                      ? result.album
                      : result.notes;
              return null;
            },
          };
          return;
        }
        window.LinerAndroid = {
          open: (url) => (window.opened = url),
          request: (id, name) =>
            queueMicrotask(() => window.linerReply(id, result[name])),
        };
      });
      await page.goto(
        server.resolvedUrls.local[0] +
          (client === "Android" ? "phone.html" : "reader.html"),
      );
      await page.locator("input[type=file]").setInputFiles({
        name: "fixture.txt",
        mimeType: "text/plain",
        buffer: Buffer.from(
          "West entrance\nPlatform five\nDeparture hall\nTicket office\n" +
            "Station marker\n".repeat(40),
        ),
      });
      await page.getByText("West entrance", { exact: true }).waitFor();
      await page.getByRole("searchbox").fill("Station");
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await page.getByText("Stations · Fixture").click();
      await page.getByText("An example song description.").waitFor();
      await page.getByRole("button", { name: "View album artwork" }).tap();
      await page.getByRole("dialog", { name: "Album artwork" }).waitFor();
      await page.getByText("No matching scans found.").waitFor();
      await page.getByRole("button", { name: "Close artwork" }).tap();
      assert.equal(
        await page.getByRole("button", { name: /Genius/ }).count(),
        1,
      );
      await page.locator(".mast .genius-link").tap();
      assert.equal(
        await page.evaluate(() => window.opened),
        "https://genius.com/stations",
      );
      await page.getByText("March 23, 2004", { exact: true }).waitFor();
      await page
        .locator('[data-line="2"] + details')
        .getByText("Two passages share one explanation.")
        .waitFor();
      assert.equal(await page.locator(".inline-note[open]").count(), 3);
      assert.equal(await page.getByText("Unmatched annotation").count(), 0);
      await page.getByRole("button", { name: "Show 1 unmatched note" }).click();
      await page.getByText("Unmatched annotation").waitFor();
      assert.equal(await page.locator(".inline-note").count(), 3);
      await page.getByRole("button", { name: "Hide 1 unmatched note" }).click();
      await page.getByText("3 annotations", { exact: true }).waitFor();
      assert.deepEqual(
        await page.locator(".annotation-score").allTextContents(),
        ["−2", "0", "+18"],
      );
      const summaries = page.locator(".inline-note summary");
      assert.deepEqual(
        await summaries.locator(".annotation-state").allTextContents(),
        ["Accepted", "Verified"],
      );
      assert.equal(
        await summaries.nth(1).locator(".annotation-state").count(),
        0,
      );
      assert.deepEqual(
        await summaries
          .locator(".annotation-score")
          .evaluateAll((nodes) => nodes.map((n) => getComputedStyle(n).color)),
        ["rgb(230, 139, 120)", "rgb(183, 183, 195)", "rgb(152, 185, 138)"],
      );
      assert.equal(
        await summaries.nth(0).getByLabel("Genius vote score: -2").count(),
        1,
      );
      const paragraphs = page
        .locator(".inline-note")
        .first()
        .locator(".body p");
      assert.deepEqual(await paragraphs.allTextContents(), [
        "The original entrance opened in 1909.",
        "The station reopened.\nA second line.",
      ]);
      const gap = await paragraphs.evaluateAll(
        ([a, b]) =>
          b.getBoundingClientRect().top - a.getBoundingClientRect().bottom,
      );
      assert.ok(gap > 0 && gap < 9);
      await page.getByRole("button", { name: "About the album" }).click();
      await page
        .getByRole("dialog")
        .getByText("An album description.")
        .waitFor();
      await page.keyboard.press("Escape");
      await page.getByText("Collapse all").tap();
      assert.equal(await page.locator("details[open]").count(), 0);
      await page.getByText("Expand all").tap();
      assert.equal(await page.locator("details[open]").count(), 3);
      await page.locator(".inline-note summary").first().tap();
      assert.equal(await page.locator("details[open]").count(), 2);
      await page.getByLabel("Replace lyrics").setInputFiles({
        name: "repeat.lrc",
        mimeType: "text/plain",
        buffer: Buffer.from(
          "[00:02]West entrance\n[00:04]Platform five\n[00:05]Departure hall\n[00:08]West entrance\n[00:12]Ticket office",
        ),
      });
      const again = page.getByRole("button", { name: "See note 1" });
      await again.waitFor();
      assert.deepEqual(await page.locator(".line").allTextContents(), [
        "West entrance",
        "Platform five",
        "Departure hall",
        "West entrance",
        "Ticket office",
      ]);
      assert.equal(
        await page.getByText("The original entrance opened in 1909.").count(),
        1,
      );
      await page.getByText("Collapse all").click();
      await again.click();
      assert.equal(await page.locator(".inline-note[open]").count(), 1);
      assert.equal(
        await page
          .locator(".inline-note summary")
          .first()
          .evaluate((el) => el === document.activeElement),
        true,
      );
      await page.getByText("Expand all").click();
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      assert.ok(
        await page
          .locator(".mast")
          .evaluate((el) => el.getBoundingClientRect().bottom < 0),
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        375,
      );
    },
  );
