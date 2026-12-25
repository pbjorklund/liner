import { preview } from "vite";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildAndroidWeb } from "../scripts/android-web.mjs";

// Serve production assets, not concurrent dev servers sharing an optimizer cache.
export async function readerServer(t, android) {
  let outDir = "dist";
  if (android && process.env.LINER_TEST_APK) outDir = "android/build/web";
  else if (android) {
    outDir = await mkdtemp(join(tmpdir(), "liner-web-"));
    const dir = outDir;
    t.after(() => rm(dir, { recursive: true, force: true }));
    await buildAndroidWeb(dir);
  }
  const server = await preview({
    configFile: false,
    envDir: false,
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.close());
  return server;
}
