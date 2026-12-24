import { build } from "vite";
import { execFileSync } from "node:child_process";
import { globSync, existsSync } from "node:fs";
import { homedir } from "node:os";
const home = homedir();
const env = { ...process.env };
env.JAVA_HOME ??= home + "/.local/share/mise/installs/java/temurin-17";
env.ANDROID_HOME ??= env.ANDROID_SDK_ROOT ?? home + "/.local/share/android-sdk";
env.PATH = env.JAVA_HOME + "/bin:" + env.PATH;
const gradle =
  env.GRADLE_BIN ??
  globSync(
    home +
      "/.gradle/wrapper/dists/gradle-8.11.1-bin/*/gradle-8.11.1/bin/gradle",
  )[0] ??
  "gradle";
const run = (bin, args) => execFileSync(bin, args, { env, stdio: "inherit" });
run("tsc", ["--noEmit"]);
await build({
  publicDir: false,
  build: {
    target: "chrome96",
    outDir: "android/build/web",
    emptyOutDir: true,
    rollupOptions: { input: "phone.html" },
  },
});
run(gradle, [
  "-p",
  "android",
  ...(env.GRADLE_OFFLINE ? ["--offline"] : []),
  "assembleDebug",
]);
const apk = "android/build/outputs/apk/debug/android-debug.apk";
const file = existsSync(apk)
  ? apk
  : globSync("android/build/outputs/apk/debug/*.apk")[0];
run(env.ANDROID_HOME + "/build-tools/35.0.0/apksigner", ["verify", file]);
console.log("Verified " + file);
