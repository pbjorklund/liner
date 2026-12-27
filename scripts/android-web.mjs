import { build } from "vite";

// Build both packaged WebView pages for the APK and the browser checks.
export function buildAndroidWeb(outDir) {
  return build({
    logLevel: "warn",
    envDir: false,
    configFile: false,
    publicDir: false,
    build: {
      target: "chrome96",
      outDir,
      emptyOutDir: true,
      rollupOptions: { input: ["phone.html", "auto.html"] },
    },
  });
}
