# Liner website

Run `npm ci` and `npm run build:site`, then open `site/index.html` for a local preview. The page uses relative paths and local fonts, so it works at a domain root or under `/liner/`. The homepage opens with the Android reader. Each mode has its own interactive preview. Tap **Bars** in the Android preview to switch between the beat grid and lyrics. The Bars section opens directly in the grid. Playback is simulated and silent. Run `npm run build:site` again after changing the reader or the example song. The manual Pages workflow builds the preview before uploading `site/`.

## Check the page

With the repository's npm dependencies installed, run `node --test tests/pages.test.mjs`. Set `CHROMIUM` to the browser executable if needed. The test serves `site/` under `/liner/`, checks seven viewport widths and exercises the sleeve, reader modes, keyboard controls and image viewer.

## Publish with GitHub Pages

Only the contents of `site/` belong on the website. Check the source and license links in `site/index.html` before publishing. Link to release downloads only after verifying the published files.

1. Confirm that the public [Liner repository](https://github.com/pbjorklund/liner) is the intended [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) source.
2. With publication approval, put `site/` and `.github/workflows/pages.yml` on `main`. In **Settings → Pages**, select **GitHub Actions** as the source.
3. Run **Actions → Publish Liner site** on `main`. The workflow runs only on request. Open the URL in the deployment result and check the sleeve, gallery and access link on a phone and a desktop.

## Refresh the app screenshots

Use Chromium, ImageMagick 7 and the [desktop and Android build tools](../README.md#build-from-source). Run these commands from the repository root:

```sh
npm run build
npm run apk
npm run screenshots
npm run build
npm run apk
npm test
```

The first builds supply the interfaces for Playwright. The capture writes PNGs to `docs/screenshots/` and five desktop WebP images to `site/screens/`. The Android gallery image comes from the installed app. The second builds embed the new pictures in the setup guides. To refresh one image, set `LINER_SHOT` to its filename without the extension.

The [example record](../scripts/screenshot-fixture.mjs) supplies original text, a sleeve drawn with the site's Anton font and simulated scores. No account or network is needed for capture.

For a different example, run `npm run screenshots -- /path/to/fixture.json /path/to/cover.jpg`. Use a local JSON fixture with `track` (including position and duration in milliseconds), `song` (including the description and album ID), `album`, timed `lrc` text and `notes`. Include a matching note at the current position and one earlier in the song. For the gallery, supply a JPEG cover and `artwork` listings for groups, editions and images. See [the capture script](../scripts/shot.mjs) for the response shapes. Keep raw fixtures and credentials outside the checkout.

Review the Linux companion, standalone desktop and Android captures. Verify the scores, pinned passage, cover and setup instructions against the app. The screenshots use simulated playback, sample annotations and a configured sign-in screen. They do not show a live account or prove the sign-in service is deployed.

### Capture the scrollable phone view

Use a disposable emulator with an up-to-date WebView. Run `npm run apk -- --test-emulator emulator-PORT` with its serial, then open the installed Liner app in portrait mode. For the gallery, use the Android 15 Pixel 5 profile at 125% text size. The current capture measures 1081 by 7332 pixels. If a replacement has different dimensions, update the phone image's width and height in `site/index.html`. With the Android SDK's `adb` on your path, run `npm run screenshots:android -- emulator-PORT` using the same serial.

The [Android capture script](../scripts/android-shot.mjs) verifies the emulator and installed APK, then supplies the fictional Night Service record to the app's WebView. It captures the rendered viewport at successive scroll positions, trims the overlaps and writes `site/screens/android.webp`. Check that the first and last notes appear once and the text has no seams. The screenshot is a single image, not a second implementation of the app.

## Update the artwork

The cover uses William P. Gottlieb's [portrait of Lester Young](https://www.loc.gov/item/2023868430/) at the Spotlite Club, New York, circa September 1946. The Library of Congress records the photograph as public domain. The sleeve uses a cutout and halftone treatment of the [888 × 950 scan](https://upload.wikimedia.org/wikipedia/commons/f/f4/Lester_Young_%28Gottlieb_09441%29.jpg). The layout, jacket lettering and record grooves live in `site/sleeve.css`.

Run `uv run scripts/sleeve.py /path/to/scan.jpg` only when changing the portrait or paper grain. App screenshots have a separate workflow.

The page uses self-hosted Latin WOFF2 subsets of Anton and DM Sans from Fontsource 5.3.1 under the SIL Open Font License. Keep the licenses in `site/fonts/` with the fonts.
