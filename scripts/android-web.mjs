import { build } from "vite";

// The APK and browser checks use the same WebView entry point and CSP.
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
      rollupOptions: { input: "phone.html" },
    },
  });
}
