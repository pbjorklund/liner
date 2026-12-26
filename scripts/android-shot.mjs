// Capture the installed, debuggable APK on a disposable emulator only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { example, exampleCover } from "./screenshot-fixture.mjs";

const serial = process.argv[2];
if (!/^emulator-\d+$/.test(serial))
  throw Error("Specify a disposable Android emulator by serial.");
const adb = (...args) =>
  execFileSync("adb", ["-s", serial, ...args], {
    encoding: "utf8",
    timeout: 15000,
  }).trim();
const app = "com.pbjorklund.liner";
assert.equal(adb("shell", "getprop", "ro.kernel.qemu"), "1");
const apk = await readFile("android/build/outputs/apk/debug/Liner-debug.apk");
const path = adb("shell", "pm", "path", app).replace(/^package:/, "");
assert.match(path, /^\/data\/app\/[\w./=~+-]+\/base\.apk$/);
assert.equal(
  adb("shell", "sha256sum", path).split(" ")[0],
  createHash("sha256").update(apk).digest("hex"),
  "Install the current debug APK first.",
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
});
try {
  example.song.cover = await exampleCover(browser);
} finally {
  await browser.close();
}

// Only the upstream data comes from the example. React renders the actual reader.
function installFixture({ track, notes, song, album, lrc }) {
  const replies = {
    connected: true,
    sign_in_ready: false,
    now_playing_enabled: true,
    now_playing: null,
    tracks: [],
    notes,
    song,
    album,
    lyrics: { id: 12345, syncedLyrics: lrc },
    search: [
      {
        id: 900001,
        title: track.title,
        artist: track.artist,
        url: "https://genius.com/",
      },
    ],
  };
  Object.defineProperty(window, "LinerAndroid", {
    configurable: true,
    value: {
      request(id, action) {
        if (!Object.hasOwn(replies, action)) throw Error("Unexpected request");
        queueMicrotask(() => window.linerReply(id, replies[action]));
      },
    },
  });
  window.exampleReady = true;
}
function connect(socket) {
  let serial = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const task = waiting.get(id);
    if (!task) return;
    waiting.delete(id);
    clearTimeout(task.timer);
    if (error) task.reject(Error(error.message));
    else task.resolve(result);
  };
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++serial;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(Error("WebView did not answer: " + method));
      }, 12000);
      waiting.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
}
async function render(call) {
  async function evaluate(expression) {
    const packet = await call("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (packet.exceptionDetails)
      throw Error("Could not render the Android fixture");
    return packet.result.value;
  }
  async function until(expression) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (await evaluate(expression)) return;
      await delay(80);
    }
    throw Error(
      "Android reader did not reach the expected state: " + expression,
    );
  }
  await until(
    `window.exampleReady && document.querySelector('input[type=search]') !== null`,
  );
  await evaluate(`(() => {
    const input=document.querySelector('input[type=search]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Half Past Two');
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.form.requestSubmit();
  })()`);
  await until(
    `document.querySelector('.results button')?.textContent.includes('North Loop')`,
  );
  await evaluate(`document.querySelector('.results button').click()`);
  await until(
    `document.querySelectorAll('.inline-note[open]').length === ${example.notes.length} && document.querySelector('.continuous .row') !== null`,
  );
  const layout = await evaluate(`(async()=>{
    await document.fonts.ready;
    await Promise.all([...document.images].map(img=>img.decode()));
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const nodes=document.querySelectorAll('.inline-note[open] .body');
    return {width:innerWidth,height:Math.ceil(document.querySelector('.continuous').getBoundingClientRect().bottom + scrollY + 25),last:nodes[nodes.length-1].innerText};
  })()`);
  assert.equal(layout.last, example.notes.at(-1).body);
  assert.ok(
    layout.width >= 300 &&
      layout.width <= 520 &&
      layout.height > layout.width * 3,
  );
  const png = await captureRows(call, evaluate, layout.height);
  assert.ok(png.readUInt32BE(20) > png.readUInt32BE(16) * 3);
  await writeFile("android/build/reader-full.png", png);
  execFileSync("magick", [
    "android/build/reader-full.png",
    "-strip",
    "-quality",
    "94",
    "site/screens/android.webp",
  ]);
  console.log(
    `Captured ${example.notes.length} expanded notes at ${png.readUInt32BE(16)} × ${png.readUInt32BE(20)}.`,
  );
}

// Android WebView repeats the first viewport for an oversized DevTools clip.
// Capture real scroll positions and trim only the overlap between viewports.
async function captureRows(call, evaluate, height) {
  const scale = await evaluate("devicePixelRatio");
  const total = Math.round(height * scale);
  const strips = [];
  let covered = 0;
  while (covered < total) {
    const offset = await evaluate(`(async () => {
      scrollTo(0,${Math.max(0, covered - 110) / scale});
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return Math.round(scrollY*devicePixelRatio);
    })()`);
    const { data } = await call("Page.captureScreenshot", { format: "png" });
    const frame = Buffer.from(data, "base64");
    const width = frame.readUInt32BE(16);
    const skip = covered - offset;
    const length = Math.min(
      total - covered,
      frame.readUInt32BE(20) - skip - 30,
    );
    assert.ok(
      skip >= 0 && length > 0 && strips.length < 15,
      "WebView did not scroll through all six notes",
    );
    strips.push(
      execFileSync(
        "magick",
        ["png:-", "-crop", `${width}x${length}+0+${skip}`, "+repage", "miff:-"],
        { input: frame, maxBuffer: 16000000 },
      ),
    );
    covered += length;
  }
  return execFileSync("magick", ["miff:-", "-append", "-strip", "png:-"], {
    input: Buffer.concat(strips),
    maxBuffer: 8000000,
  });
}

async function capture(port) {
  const targets = await (
    await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(6000),
    })
  ).json();
  const pages = targets.filter(
    (t) => t.url === "https://appassets.androidplatform.net/phone.html",
  );
  assert.equal(
    pages.length,
    1,
    "Open Liner in the foreground on the emulator.",
  );
  const address = new URL(pages[0].webSocketDebuggerUrl);
  assert.equal(address.host, `127.0.0.1:${port}`);
  const socket = new WebSocket(address);
  await once(socket, "open", { signal: AbortSignal.timeout(5000) });
  const call = connect(socket);
  try {
    await call("Page.enable");
    await call("Runtime.enable");
    const { identifier } = await call("Page.addScriptToEvaluateOnNewDocument", {
      source: `(${installFixture})(${JSON.stringify(example)})`,
    });
    try {
      await call("Page.reload", { ignoreCache: true });
      await render(call);
    } finally {
      await call("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      await call("Page.reload", { ignoreCache: true });
    }
  } finally {
    socket.close();
  }
}
const pid = adb("shell", "pidof", app);
assert.match(pid, /^\d+$/);
const port = adb(
  "forward",
  "tcp:0",
  "localabstract:webview_devtools_remote_" + pid,
);
assert.match(port, /^\d+$/);
try {
  await capture(port);
} finally {
  adb("forward", "--remove", "tcp:" + port);
}
