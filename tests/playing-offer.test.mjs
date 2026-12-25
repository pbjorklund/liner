import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";

const TRACK = {
  id: "",
  title: "Half Past Two",
  artist: "North Loop",
  album: "Night Service",
  app: "TIDAL",
  playing: true,
  position: 40000,
  duration: 203000,
};
const ONE = {
  id: 1,
  title: "Half Past Two",
  artist: "North Loop",
  url: "https://genius.com/a",
};
const MANY = [
  {
    id: 1,
    title: "Half Past Two",
    artist: "Other singer",
    url: "https://genius.com/a",
  },
  {
    id: 2,
    title: "Half Past Two",
    artist: "North Loop",
    url: "https://genius.com/b",
  },
];

test("Android offers to open the song playing in another app", async (t) => {
  const server = await readerServer(t, true);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 375, height: 760 },
    hasTouch: true,
  });
  t.after(() => context.close());
  // The saved "playing" object decides whether access is granted and what plays.
  await context.addInitScript(
    (track) => {
      localStorage.setItem("liner.guide.seen", "1");
      const saved = JSON.parse(localStorage.getItem("test.playing") || "null");
      window.state = {
        access: !!saved,
        track: saved?.track ?? track,
        calls: [],
        searches: [],
        settings: 0,
      };
      window.LinerAndroid = {
        open: () => {},
        listenerSettings: () => (window.state.settings += 1),
        request: (id, action, value) =>
          queueMicrotask(() => {
            const s = window.state;
            s.calls.push(action);
            if (action === "search") s.searches.push(value);
            const replies = {
              connected: true,
              sign_in_ready: false,
              now_playing_enabled: s.access,
              now_playing: s.track,
              search: saved?.hits ?? [track.one],
              song: {
                description: "An example song description.",
                albumId: 3,
                albumName: "Field notes",
                cover: "",
                date: "March 23, 2004",
              },
              album: { description: "An album description." },
              notes: [],
            };
            window.linerReply(
              id,
              action in replies ? structuredClone(replies[action]) : null,
            );
          }),
      };
    },
    { one: ONE },
  );
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  await page.goto(server.resolvedUrls.local[0] + "phone.html");

  // No access yet: one offer, with a way to say not now.
  await page.getByText("Allow", { exact: true }).waitFor();
  await page.getByText("Allow", { exact: true }).tap();
  await page.waitForFunction(() => window.state.settings === 1);
  await page.evaluate((track) => {
    Object.assign(window.state, { access: true, track });
    window.dispatchEvent(new Event("liner-resume"));
  }, TRACK);
  await page.getByText("Open this song").waitFor();
  assert.equal(await page.locator(".now-playing nav").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.state.searches), []);
  await page.evaluate(() => {
    window.state.track = null;
  });
  await page.getByText(/No song available/).waitFor();
  await page.evaluate(() => {
    window.state.access = false;
    window.dispatchEvent(new Event("liner-resume"));
  });
  await page.getByText("Not now", { exact: true }).tap();
  await page.locator(".now-playing").waitFor({ state: "detached" });
  await page.reload();
  await page.getByRole("searchbox").waitFor();
  assert.equal(
    await page.locator(".now-playing").count(),
    0,
    "stays dismissed",
  );

  // With access, the playing song is offered and opened when the match is clear.
  await page.evaluate((track) => {
    localStorage.removeItem("liner.nowplaying");
    localStorage.setItem("test.playing", JSON.stringify({ track }));
  }, TRACK);
  await page.reload();
  await page.locator(".now-playing").getByText("Half Past Two").waitFor();
  await page.getByText("Open this song").tap();
  await page.getByText("An example song description.").waitFor();
  assert.deepEqual(await page.evaluate(() => window.state.searches), [
    "North Loop Half Past Two",
  ]);

  // Several matches leave the choice to the person.
  await page.evaluate(
    ([track, hits]) =>
      localStorage.setItem("test.playing", JSON.stringify({ track, hits })),
    [TRACK, MANY],
  );
  await page.reload();
  await page.getByText("Open this song").tap();
  await page.getByText("Several songs match. Choose the right one.").waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Half Past Two · North Loop" })
      .count(),
    1,
  );
});
