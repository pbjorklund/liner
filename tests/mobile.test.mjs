import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "vite";

test("Android reader: local file, manual song search, inline passages and album", async (t) => {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0, open: false },
    logLevel: "error",
  });
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: "/usr/sbin/chromium",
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
        { id: 11, fragment: "Missing passage", body: "Unmatched annotation" },
        {
          id: 9,
          fragment: "West entrance",
          body: "\nThe original entrance opened in 1909.\r\n  \r\n\n\nThe station reopened.\nA second line.\n",
        },
        {
          id: 10,
          fragment: "Platform five Departure hall",
          body: "Two passages share one explanation.",
        },
      ],
    };
    window.LinerAndroid = {
      open: (url) => (window.opened = url),
      request: (id, name) =>
        queueMicrotask(() => window.linerReply(id, result[name])),
    };
  });
  await page.goto(server.resolvedUrls.local[0] + "phone.html");
  await page.locator("input[type=file]").setInputFiles({
    name: "fixture.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "West entrance\nPlatform five\nDeparture hall\n" +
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
  assert.equal(await page.getByRole("button", { name: /Genius/ }).count(), 1);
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
  assert.equal(await page.locator(".inline-note[open]").count(), 2);
  assert.equal(await page.getByText("Unmatched annotation").count(), 0);
  await page.getByText("2 annotations", { exact: true }).waitFor();
  const paragraphs = page.locator(".inline-note").first().locator(".body p");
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
  await page.getByRole("dialog").getByText("An album description.").waitFor();
  await page.keyboard.press("Escape");
  await page.getByText("Collapse all").tap();
  assert.equal(await page.locator("details[open]").count(), 0);
  await page.getByText("Expand all").tap();
  assert.equal(await page.locator("details[open]").count(), 2);
  await page.locator(".inline-note summary").first().tap();
  assert.equal(await page.locator("details[open]").count(), 1);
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
});
