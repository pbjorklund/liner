# Working on Liner

## Privacy by default

- Keep the app, website and services free of ads, tracking, analytics and device fingerprinting.
- Search and listening history, preferences, saved items and caches may persist on the listener's device. Let listeners clear that data. Keep it out of logs and error reports.
- Keep user data on the device by default. Do not upload or sync local history. If a feature the listener chooses requires a network request, explain what goes where and why, then send only what that request needs. For example, send the current search query, not past searches.
- For changes that handle user data, verify what leaves the device, what persists after restart and what remains after clearing data or disconnecting an account.

## Development and delivery

- Read the current branch and working tree before editing. Stage named paths only. Never include local account bindings, real environment files, private fixtures or credentials in a commit, artifact or screenshot.
- The Linux companion follows SONE. Android and the standalone desktop reader share the phone view. Keep matching and numbering in `src/timing.ts`. A local file takes priority over cached and online lyrics.
- Keep tokens in the native credential store, out of JavaScript storage, logs and packaged assets. Use synthetic text, metadata and credentials in tests. Do not query or control the listener's player to test a change.
- For reader changes, device checks or an APK, use [liner-reader](.agents/skills/liner-reader/SKILL.md). For the Genius service, Wrangler, secrets or callback configuration, use [liner-cloudflare](.agents/skills/liner-cloudflare/SKILL.md).
- GitHub Pages serves only `site/`. Never put Worker code, configuration or credentials there. Keep packaging and deployments manual. A passing build is not approval to publish.
