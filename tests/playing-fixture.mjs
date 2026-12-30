import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";

const track = {
  id: "track-1",
  title: "Half Past Two",
  artist: "North Loop",
  album: "Night Service",
  app: "Player",
  player: "test.player",
  playing: true,
  position: 40000,
  duration: 203000,
};
const next = { ...track, id: "track-2", title: "Gate", position: 100 };
const songs = [track, next, { ...track, title: "Westbound" }].map(
  ({ title, artist }, index) => ({
    id: index + 1,
    title,
    artist,
    url: `https://genius.com/songs/${index + 1}`,
  }),
);

async function reader(t, initial = {}, entry = "phone.html") {
  const server = await readerServer(t, true);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 375, height: 760 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  context.setDefaultTimeout(6000);
  const errors = [];
  const base = server.resolvedUrls.local[0];
  await context.route("**/*", (route) => {
    if (route.request().url().startsWith(base)) return route.continue();
    errors.push(route.request().resourceType());
    return route.abort();
  });
  context.on("weberror", (error) => errors.push(error.error().message));
  t.after(() => assert.deepEqual(errors, []));
  const page = await context.newPage();
  await page.addInitScript(
    ({ track, songs, initial }) => {
      localStorage.setItem("liner.guide.seen", "1");
      const state = {
        connected: sessionStorage.disconnected !== "yes",
        access: true,
        track,
        calls: [],
        searches: [],
        lyrics: [],
        settings: 0,
        held: [],
        ...initial,
        ...JSON.parse(sessionStorage.launch ?? "{}"),
      };
      window.state = state;
      if (initial.car) {
        window.LinerAuto = {
          enabled: () => sessionStorage.car === "on",
          setEnabled(enabled) {
            if (state.saveFailed) return false;
            sessionStorage.car = enabled ? "on" : "off";
            return true;
          },
          share(value) {
            state.shared = value;
          },
          forget() {
            state.shared = "";
            state.forgotten = true;
          },
        };
      }
      Object.defineProperty(navigator, "onLine", { get: () => !state.offline });
      function lyrics(value) {
        const payload = JSON.parse(value);
        state.lyrics.push(payload);
        if (state.lyricReplies) return state.lyricReplies.shift() ?? null;
        const id = songs.find((s) => s.title === payload.track.title)?.id;
        const lines = Array.from(
          { length: 10 },
          (_, n) => `[0${Math.floor(n / 6)}:${n % 6}0]Marker ${n} ${id}`,
        );
        return { id, syncedLyrics: lines.join("\n") };
      }
      function response(action, value) {
        switch (action) {
          case "sign_in_ready":
            return false;
          case "connected":
            return state.connected;
          case "save":
            sessionStorage.disconnected = value ? "no" : "yes";
            state.connected = Boolean(value);
            return state.connected;
          case "now_playing_enabled":
            return state.access;
          case "now_playing":
            return state.track;
          case "search":
            state.searches.push(value);
            return (
              state.answers?.[value] ??
              state.hits ??
              songs.filter((s) => value.includes(s.title))
            );
          case "song":
            return {
              description: `Summary ${value}`,
              albumName: "Alternate",
              cover: state.cover,
            };
          case "notes":
            return [
              {
                id: Number(value),
                fragment: "Marker 4",
                body: `Note ${value}`,
              },
            ];
          case "lyrics": {
            return lyrics(value);
          }
          default:
            throw Error("Unexpected request: " + action);
        }
      }
      window.LinerAndroid = {
        listenerSettings: () => {
          state.settings++;
        },
        request(id, action, value) {
          state.calls.push(action);
          const result = structuredClone(
            state.responses?.[action] ?? response(action, value),
          );
          const reply = () => window.linerReply(id, result);
          if (state.hold === action) state.held.push(reply);
          else queueMicrotask(reply);
        },
      };
    },
    { track, songs, initial },
  );
  await page.goto(base + entry);
  return page;
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const summary = (page, id) => page.getByText(`Summary ${id}`, { exact: true });
const current = (page) => page.locator(".line[aria-current]");
const searches = (page) => page.evaluate(() => window.state.searches);
async function change(page, values, event) {
  await page.evaluate(
    ([values, event]) => {
      Object.assign(window.state, values);
      if (event) window.dispatchEvent(new Event(event));
    },
    [values, event],
  );
}
async function polls(page, count = 2) {
  const before = await page.evaluate(
    () => window.state.calls.filter((a) => a === "now_playing").length,
  );
  await page.waitForFunction(
    (target) =>
      window.state.calls.filter((a) => a === "now_playing").length >= target,
    before + count,
  );
}

export {
  track,
  next,
  songs,
  reader,
  button,
  summary,
  current,
  searches,
  change,
  polls,
};
