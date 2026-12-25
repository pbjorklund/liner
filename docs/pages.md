# Liner website

Open `site/index.html` for a local preview. The page uses relative paths and local fonts, so it works at a domain root or under `/liner/`. It does not need the desktop app, an API token or a build step.

## Check the page

With the repository's npm dependencies installed, run `node --test tests/pages.test.mjs`. Set `CHROMIUM` to the browser executable if needed. The test serves `site/` under `/liner/`, checks seven viewport widths and exercises the sleeve, screenshot selector, keyboard controls and image viewer.

## Publish with GitHub Pages

Only the contents of `site/` belong on the website. Check the access notice and the repository link in `site/index.html` before publishing. The current link is for people with access to the private repository. Do not promise public downloads until those files are available.

1. Confirm the repository plan supports Pages and the intended audience can see the site. [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) can publish a public website from a private repository.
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

The first builds supply the interfaces for Playwright. The capture writes PNGs to `docs/screenshots/` and six WebP copies to `site/screens/`. The second builds embed the new pictures in the setup guides. To refresh one image, set `LINER_SHOT` to its filename without the extension.

The [example record](../scripts/screenshot-fixture.mjs) supplies original text, a sleeve drawn with the site's Anton font and simulated scores. No account or network is needed for capture.

For a different example, run `npm run screenshots -- /path/to/fixture.json /path/to/cover.jpg`. Use a local JSON fixture with `track` (including position and duration in milliseconds), `song` (including the description and album ID), `album`, timed `lrc` text and `notes`. Include a matching note at the current position and one earlier in the song. For the gallery, supply a JPEG cover and `artwork` listings for groups, editions and images. See [the capture script](../scripts/shot.mjs) for the response shapes. Keep raw fixtures and credentials outside the checkout.

Review the Linux companion, standalone desktop and Android captures. Verify the scores, pinned passage, cover and setup instructions against the app. The screenshots use simulated playback and sample annotations, not a live account.

## Update the artwork

The cover uses William P. Gottlieb's [portrait of Lester Young](https://www.loc.gov/item/2023868430/) at the Spotlite Club, New York, circa September 1946. The Library of Congress records the photograph as public domain. The sleeve uses a cutout and halftone treatment of the [888 × 950 scan](https://upload.wikimedia.org/wikipedia/commons/f/f4/Lester_Young_%28Gottlieb_09441%29.jpg). The layout, jacket lettering and record grooves live in `site/sleeve.css`.

Run `uv run scripts/sleeve.py /path/to/scan.jpg` only when changing the portrait or paper grain. App screenshots have a separate workflow.

Fonts are self-hosted Latin WOFF2 subsets from Fontsource 5.3.1: Anton and DM Sans under the SIL Open Font License, and Permanent Marker under the Apache License 2.0. Keep the licenses in `site/fonts/` with the fonts.
