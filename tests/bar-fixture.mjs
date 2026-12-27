import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";
import { example, exampleCover } from "../scripts/screenshot-fixture.mjs";

// Synthetic verse with interleaved internal and ending sounds.
export const verse = [
  "Cold glow on the snow tonight",
  "Slow flow in the rain",
  "Rails ring in the pale light",
  "Brass sings on the last train",
  "Wide eyes at the riverside",
  "White lines under city lights",
  "Tide rolls on the other side",
  "Two kites in the morning sky",
  "Night fades into shades of blue",
  "New shoes on the avenue",
  "Half past two and a mile to go",
  "One last stop in the falling snow",
];
function stamp(ms) {
  return "00:" + (ms / 1000).toFixed(3).padStart(6, "0");
}
const lrc = verse
  .map((line, i) => {
    const words = line.split(" ");
    const start = i * 2000;
    const positions = [
      [100, 460, 800, 1040, 1330, 1770],
      [120, 460, 1050, 1280, 1740],
    ][i];
    return (
      "[" +
      stamp(start) +
      "]" +
      words
        .map(
          (word, j) =>
            "<" +
            stamp(
              start +
                (positions?.[j] ??
                  Math.round(((j + 0.5) * 2000) / words.length)),
            ) +
            ">" +
            word,
        )
        .join(" ")
    );
  })
  .join("\n");
export async function reader(t, kind, source = lrc, virtualTime = false) {
  const phone = kind === "phone";
  const server = await readerServer(t, phone);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const origin = server.resolvedUrls.local[0];
  const context = await browser.newContext({
    viewport: phone
      ? { width: 360, height: 800 }
      : { width: 1100, height: 840 },
    isMobile: phone,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  if (virtualTime) await page.clock.install();
  page.setDefaultTimeout(7500);
  const failures = [];
  page.on("pageerror", (err) => failures.push(err.message));
  await page.route("**/*", (route) => {
    if (route.request().url().startsWith(origin)) return route.continue();
    failures.push("unexpected external request");
    return route.abort();
  });
  t.after(() => assert.deepEqual(failures, []));
  const track = {
    ...example.track,
    position: 4500,
    duration: 24000,
    playing: false,
    art: await exampleCover(browser),
  };
  await page.addInitScript(
    ({ phone, source, track }) => {
      const provider = typeof source === "object" ? source : undefined;
      localStorage.setItem("liner.guide.seen", "1");
      window.seeks = [];
      window.track = track;
      if (phone) {
        const account = provider
          ? {
              connected: true,
              search: [{ id: 1, title: track.title, artist: track.artist }],
              song: { albumName: track.album },
              notes: [],
              lyrics: provider,
            }
          : {};
        if (provider) track.playing = true;
        window.LinerAndroid = {
          request: (id, name) =>
            queueMicrotask(() =>
              window.linerReply(
                id,
                name === "now_playing_enabled"
                  ? true
                  : name === "now_playing"
                    ? { ...track, app: "Music" }
                    : (account[name] ?? false),
              ),
            ),
        };
        return;
      }
      if (source && !provider)
        localStorage.setItem('liner:"night-service"', source);
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          if (cmd === "playback") return structuredClone(window.track);
          if (cmd === "has_token") return true;
          if (cmd === "genius" && args.query)
            return [{ id: 1, title: track.title, artist: track.artist }];
          if (cmd === "genius" && args.song)
            return [
              { id: 1, fragment: "Cold glow", body: "The opening passage." },
            ];
          if (cmd === "seek") window.seeks.push(args.positionMs);
          if (cmd === "lrclib" && provider) return provider;
          if (cmd === "lrclib") throw Error("Local precedence lost");
          if (cmd === "theme") return {};
          return null;
        },
      };
    },
    { phone, source, track },
  );
  await page.goto(origin + (phone ? "phone.html" : ""));
  if (phone && typeof source === "string") await attachLyrics(page, source);
  return page;
}

export async function attachLyrics(page, source) {
  await page.getByText("Half Past Two", { exact: false }).first().waitFor();
  await page.getByLabel("Open lyrics · LRC or TXT").setInputFiles({
    name: "local.lrc",
    mimeType: "text/plain",
    buffer: Buffer.from(source),
  });
}

export async function checkFittedRows(page) {
  const pane = page.getByRole("region", { name: "Lyrics in bars" });
  await pane.locator(".bar-word").first().waitFor();
  await page.waitForFunction(() => {
    const el = document.querySelector(".bar-scroll");
    const width = el.querySelector(".bar-sheet").offsetWidth;
    return width <= el.clientWidth && width >= el.clientWidth - 5;
  });
  const issues = await pane.evaluate((el) => {
    function inside(box, cell) {
      return (
        box.left >= cell.left &&
        box.right <= cell.right &&
        box.top >= cell.top &&
        box.bottom <= cell.bottom
      );
    }
    const errors = [];
    if (el.scrollWidth !== el.clientWidth || el.scrollLeft) errors.push("pan");
    for (const row of el.querySelectorAll(".measure")) {
      let previous;
      for (const button of row.querySelectorAll("button")) {
        const box = button.getBoundingClientRect();
        const cell = button.closest(".bar-cell").getBoundingClientRect();
        const word = button.textContent;
        if (!inside(box, cell)) errors.push([word, "outside beat"]);
        if (previous && box.left < previous.right - 0.05)
          errors.push([word, "overlap"]);
        if (previous && Math.abs(box.top - previous.top) > 0.1)
          errors.push([word, "another line"]);
        const range = new Range();
        range.selectNodeContents(button);
        const text = range.getBoundingClientRect();
        if (
          text.height > box.height + 1 ||
          text.width > box.width + 1 ||
          !box.width
        )
          errors.push([word, "wrapped or hidden"]);
        previous = box;
      }
    }
    return errors;
  });
  assert.deepEqual(issues, []);
}
