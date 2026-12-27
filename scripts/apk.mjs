import { buildAndroidWeb } from "./android-web.mjs";
import { execFileSync } from "node:child_process";
import { copyFileSync, globSync } from "node:fs";
import { homedir } from "node:os";
const [, , option, serial] = process.argv;
if (option && (option !== "--test-emulator" || !/^emulator-\d+$/.test(serial)))
  throw Error("Usage: npm run apk [-- --test-emulator emulator-PORT]");
const home = homedir();
const env = { ...process.env };
env.JAVA_HOME ??= home + "/.local/share/mise/installs/java/temurin-17";
env.ANDROID_HOME ??= env.ANDROID_SDK_ROOT ?? home + "/.local/share/android-sdk";
env.PATH = env.JAVA_HOME + "/bin:" + env.PATH;
const gradle =
  env.GRADLE_BIN ??
  globSync([
    home + "/.gradle/wrapper/dists/gradle-9.9.4-bin/*/gradle-9.9.4/bin/gradle",
    home + "/.local/share/mise/installs/gradle/9.9.4/gradle-9.9.4/bin/gradle",
  ])[0] ??
  "gradle";
const run = (bin, args) => execFileSync(bin, args, { env, stdio: "inherit" });
run("tsc", ["--noEmit"]);
await buildAndroidWeb("android/build/web");
copyFileSync("LICENSE", "android/build/web/LICENSE");
run(gradle, [
  "-p",
  "android",
  ...(env.GRADLE_OFFLINE ? ["--offline"] : []),
  "lintDebug",
  "assembleDebug",
  ...(serial ? ["assembleDebugAndroidTest"] : []),
]);
const file = "android/build/outputs/apk/debug/Liner-debug.apk";
const signer = env.ANDROID_HOME + "/build-tools/37.0.0/apksigner";
run(signer, ["verify", file]);
console.log("Verified " + file);
if (serial) {
  const adb = env.ANDROID_HOME + "/platform-tools/adb";
  const device = ["-s", serial];
  const shell = (...args) =>
    execFileSync(adb, [...device, "shell", ...args], {
      env,
      encoding: "utf8",
      timeout: 90000,
    });
  if (shell("getprop", "ro.kernel.qemu").trim() !== "1")
    throw Error("Select a disposable Android emulator.");
  const tests =
    "android/build/outputs/apk/androidTest/debug/Liner-debug-androidTest.apk";
  run(signer, ["verify", tests]);
  for (const apk of [file, tests]) run(adb, [...device, "install", "-r", apk]);
  function instrument(...options) {
    const report = shell(
      "am",
      "instrument",
      "-w",
      ...options,
      "com.pbjorklund.liner.test/androidx.test.runner.AndroidJUnitRunner",
    );
    console.log(report);
    if (!/OK \([1-9]\d* tests?\)/.test(report))
      throw Error("Android checks did not pass.");
  }
  if (env.LINER_GENIUS_ORIGIN === "") instrument("-e", "linerSignIn", "off");
  else instrument();
  const webview = shell("pm", "list", "packages", "org.chromium.webview_shell");
  if (webview.trim() === "package:org.chromium.webview_shell") {
    instrument(
      "-e",
      "linerBrowser",
      "webview-shell",
      "-e",
      "class",
      "com.pbjorklund.liner.SignInTest",
    );
  } else
    console.log(
      "WebView Shell not installed. Only the socket handoff was tested.",
    );
}
