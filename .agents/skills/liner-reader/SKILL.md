---
name: liner-reader
description: Tests Liner reader changes across Linux, TV, standalone desktop and Android. Use for playback, lyrics, annotation layout, app setup and APK verification, not Cloudflare deployment.
---

# Verify the readers

Run commands from the repository root with Node 24 or later. Use the Chromium executable on this machine for `CHROMIUM`.

1. Run `npm ci` if dependencies are missing, then `npm run build:web` and `npm test`. Browser tests use the built assets. Rebuild before retesting UI changes.
2. For Rust changes run `cargo fmt --manifest-path src-tauri/Cargo.toml --check`, `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `dbus-run-session -- cargo test --locked --manifest-path src-tauri/Cargo.toml`. The isolated bus keeps seek tests away from the real player.
3. For Android, run `npm run apk` and `LINER_TEST_APK=1 npm test`. To test on a disposable Android emulator, verify the AVD name, then pass its explicit serial to `npm run apk -- --test-emulator emulator-PORT`. Do not select a phone by default. USB database names can be wrong. Match the manufacturer, hardware model and transport with the owner before any physical-device action.
4. Check a fresh installation and an existing account. Verify offline use, a rejected request, rate limiting, disconnect, track switches and local file precedence. Enter no real credentials in tests. Report emulator results separately from phone results.

For Android Auto layout changes, check a four-line fixture with a matching note. Verify that the first two media rows contain all four lyrics in order. Only the current line should carry a marker. The note belongs below the lyrics. A media browser test verifies the rows Liner sends, not how many fit on a dashboard.

For screenshot changes, follow `docs/pages.md`. Use the built-in fictional record and rebuild both clients after capture. Confirm the packaged tours contain the new images.

For Bars changes, check the desktop and phone examples in `tests/bar-patterns.test.mjs`. A word with only a line timestamp must split across the downbeat without a manual mark. A fixture with syllable timestamps cannot prove that behavior. Verify that estimates never replace supplied times or saved corrections.
