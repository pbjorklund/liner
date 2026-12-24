// Design check: renders Liner with a fixed track, theme and annotations and saves a screenshot.
// Usage: node scripts/shot.mjs [output.png] [--locked] [--notes]
import { chromium } from "playwright-core";
import { preview } from "vite";

const output = process.argv[2] ?? "/tmp/liner.png";
const flags = new Set(process.argv.slice(3));
const server = await preview({ preview: { host: "127.0.0.1", port: 0, open: false } });
const browser = await chromium.launch({ executablePath: "/usr/sbin/chromium" });
const page = await browser.newPage({ viewport: { width: 620, height: 860 }, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.error(e));
await page.addInitScript((flags) => {
  window.track = { title: "Raid (feat. MED)", artist: "Madvillain, Madlib, MF DOOM, MED", album: "Madvillainy", position: 34500, duration: 151000, playing: true, id: "1" };
  const theme = { mode: "dark", bg: "#1f1f28", surface: "#17171e", deep: "#111116", raised: "#363646", fg: "#dcd7ba", muted: "#727169", accent: "#dcd7ba", link: "#7e9cd8", warn: "#c0a36e" };
  const lines = ["Two, two, one, two", "How DOOM hold heat, and preach non-violence?", "Shhh, he 'bout to start the speech, c'mon, silence", "On one scary night, I seen four terror lts", "In a black four-door with a four-four", "On the freestyle tip, it's best to let it fly", "With the pen or the ink, the pad is the pulpit"];
  window.notes = [{ id: 9, fragment: "hold heat, and preach non-violence", body: "DOOM is asking how he can threaten with violence in his music while also promoting peace. It is a paradox that has been present in hip-hop since its early days.", author: "genius-editor", url: "https://genius.com/a" }, { id: 10, fragment: "the pad is the pulpit", body: "The notepad becomes a preacher's podium: the place he delivers his sermon.", author: "editor_2", url: "https://genius.com/b" }];
  window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => cmd === "playback" ? structuredClone(window.track) : cmd === "has_token" ? true : cmd === "theme" ? theme : cmd === "genius" ? (args.query ? [{ id: 7, title: "Raid (feat. MED)", artist: "Madvillain", url: "https://genius.com/x" }] : window.notes) : cmd === "lrclib" ? { syncedLyrics: lines.map((t, i) => `[00:${String(30 + i * 4).padStart(2, "0")}.00] ${t}`).join("\n") } : null };
}, [...flags]);
await page.goto(server.resolvedUrls.local[0]);
await page.locator("article").first().waitFor();
if (flags.has("--notes")) await page.getByRole("button", { name: /^All notes/ }).click();
if (flags.has("--locked")) await page.locator("button.line").nth(6).click();
await page.waitForTimeout(1600);
await page.screenshot({ path: output });
await browser.close();
server.close();
