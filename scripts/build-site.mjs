import { build } from "vite";
import { example } from "./screenshot-fixture.mjs";

const {
  track: { title, artist },
  lrc,
  notes,
} = example;
await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    __SONG__: JSON.stringify({ title, artist, lrc, notes }),
  },
  build: {
    outDir: "site/preview",
    lib: {
      entry: "src/sitePreview.tsx",
      name: "LinerPreview",
      formats: ["iife"],
      fileName: () => "android.js",
      cssFileName: "android",
    },
  },
});
