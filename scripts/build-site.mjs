import { copyFile } from "node:fs/promises";
import { dictionary } from "cmu-pronouncing-dictionary";
import { build } from "vite";
import { example } from "./screenshot-fixture.mjs";
import { previewLyrics } from "./preview-lyrics.mjs";

const {
  track: { title, artist },
  lrc,
  notes,
} = example;
// Ship only the pronunciations used by the fictional record.
const words = new Set(lrc.toLowerCase().match(/[a-z]+(?:'[a-z]+)*/g));
const pronunciations = Object.fromEntries(
  Object.entries(dictionary).filter(([key]) => words.has(key.split("(")[0])),
);
await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    __SONG__: JSON.stringify({
      title,
      artist,
      lrc: previewLyrics(lrc, pronunciations),
      notes,
      pronunciations,
    }),
  },
  build: {
    outDir: "site/preview",
    // The silent demo has no editor. Exclude it before Vite emits its audio worker.
    rollupOptions: { external: ["./BarEditor.tsx"] },
    lib: {
      entry: "src/sitePreview.tsx",
      name: "LinerPreview",
      formats: ["iife"],
      fileName: () => "android.js",
      cssFileName: "android",
    },
  },
});
await copyFile("src/bar-notices.txt", "site/preview/bar-notices.txt");
