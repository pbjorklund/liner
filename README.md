# Liner

Follow a verse as it plays, or stop to read a footnote without pausing the song. Liner pairs lyrics with [Genius](https://genius.com/) annotations. It follows whatever is playing on your Linux desktop and runs as a standalone reader on Linux, macOS, Windows and Android.

![The current lyric in gold on the left, aligned with the live note and its vote score on the right.](docs/screenshots/follow.png)

The screenshots use a fictional record, *Night Service* by North Loop. The notes, votes and editorial labels are examples, not live Genius data.

## First run

In builds with browser sign-in, choose **Sign in with Genius** in the [setup guide](docs/screenshots/setup.png). Sign in on Genius in your usual browser, approve access and return to Liner on the same device. You do not need to register a developer app or paste a key. If you cancel or the three-minute window expires, start again in Liner.

Browser sign-in needs a [configured sign-in service](docs/genius.md). Builds without one say so. If you already connected Genius, Liner keeps using your saved connection. **Settings → Use an existing token** remains available for earlier setups.

Choose **Skip for now** to read without connecting. To return to the walkthrough, open **Settings → Setup guide**.

## Listen on Linux

Start a song in any player, such as [SONE](https://github.com/lullabyX/sone), Spotify or a browser tab, and open Liner in the same desktop session. You can leave Liner on a second monitor. As the track changes, it updates the artwork, title, release date and lyrics. Open **Settings** to connect Genius for annotations and song context. Liner follows whichever player is playing on your desktop, such as SONE, Spotify or a browser tab playing music. When another player starts, Liner follows that one instead. To stay on one player, choose it under **Settings → Playback source**.

- **Click a lyric** to seek in the player. Each line has its own timestamp, even when several lines share a footnote.
- **Click a blue number or its annotation** to pin a passage without seeking. An italic line, pin and dashed connector mark your place. The live highlight keeps moving.
- **Read the score** beside a contributor's name. Green means a positive vote total, gray means zero and red means a negative total. A negative note gets a little dimmer until you pin it or playback reaches it. Blue numbers identify passages, not votes.
- **Verified** and **Accepted** describe the annotation, not its author or score. Liner shows these labels only when Genius reports them.
- **Scroll either column** to browse. Choose **Resume live** to bring the current lyric and note back together.
- **Switch layouts** in **Track options**. Choose [Inline](docs/screenshots/inline.png) for one column with collapsible notes or **Two columns** to read them side by side. Both follow playback. If you scroll away, switching layouts keeps your reading position until you choose **Resume live**.
- **Open Track options** to correct a match, switch to **All notes**, or adjust the lyrics by 100 milliseconds at a time. Liner remembers the offset for that track.

![A dashed connector marks pinned footnote 2 while playback advances to footnote 3.](docs/screenshots/pin.png)

[Track options](docs/screenshots/options.png) · [All notes](docs/screenshots/notes.png) · [Settings](docs/screenshots/settings.png)

## Read from the couch

On Linux, choose **Settings → Enter TV mode**. Liner fills the screen with large type. As on desktop, the highlight starts at the top. Once the highlight reaches a quarter of the way down, the lyrics scroll to keep it there. On desktop, the note heading follows the same line. The cover, track details and current note sit beside it. When a line has no annotation, the last note stays visible.

![Liner in TV mode with the current line highlighted beside the cover and annotation.](docs/screenshots/tv.png)

Use **Left** and **Right** to browse notes, or **Up** and **Down** to scroll a long note. Browsing pins the note without pausing playback. Press **Enter** to resume following the music, or **Esc** to return to the desktop reader.

## Look inside the sleeve

Click the cover to open the artwork viewer. Use the arrows, the Left and Right keys, or a swipe to turn pages. Click the image to switch between fitting the window and showing it at its original size.

![The Night Service cover with a vinyl edition selected in the artwork viewer.](docs/screenshots/artwork.png)

Liner starts with the player's cover. It looks up editions on [MusicBrainz](https://musicbrainz.org/) and lists approved scans from the [Cover Art Archive](https://coverartarchive.org/). A vinyl pressing might have a back cover, poster and labels for each side, while another edition might only have the front.

Choose a different edition, paste a specific MusicBrainz **release** URL under **Release link**, or use **Add scans** to browse your own JPEG, PNG or WebP files. Liner sorts local scans by filename. The [album description](docs/screenshots/album.png) opens separately under **About the album**.

## Read without a player

Search by artist and title and choose a result. Liner displays saved lyrics first and checks LRCLIB for updates in the background. Each note appears below the passage it explains. If there are no timed lyrics, you can still browse the notes or open your own TXT or LRC file. Local files work without a Genius account.

![The standalone desktop reader shows the song summary and an uninterrupted column of lyrics and notes.](docs/screenshots/reader.png)

Choose [Collapse all](docs/screenshots/reader-collapsed.png) for an uninterrupted view of the words. Windows, macOS and Linux ARM64 open this reader by default. On Linux x64, run `liner --reader` to switch from live lyrics to the reader.

## Listen on Android

Choose **Allow** and grant notification access to **Liner now playing** in Android Settings. Liner reads the song and playback position from your player. It doesn't read notification content, send alerts, use the microphone or control playback. Choose **Not now** to search by hand. You can change access later under **Settings → Manage notification access**.

With Genius connected, start a song in your music app and open Liner. It opens a clear match automatically and switches songs as you listen. If you leave Liner, it picks up the current song when you return. If the match is uncertain, choose a recording from the results. **Search results** lets you browse without reopening the same song. Liner follows the next track automatically.

When the player shares its position, Liner highlights the current line in timed lyrics. Scroll to read at your own pace and tap **Resume live** to catch up. Without Genius, you can still see the current song and open a local file.

<p>
  <img src="docs/screenshots/android.png" width="40%" alt="The Android reader shows each note below its passage.">
  <img src="docs/screenshots/android-collapsed.png" width="40%" alt="The same song with the notes collapsed to show more lines.">
</p>

Notes start expanded. Tap a contributor's name to fold one note or use **Collapse all** and **Expand all**. The song summary scrolls away with the page. A narrow desktop window uses the same layout and still lets you click lyrics to seek.

## Download Liner

Choose [Android v0.2.2](https://github.com/pbjorklund/liner/releases/tag/v0.2.2) or [desktop v0.2.0](https://github.com/pbjorklund/liner/releases/tag/v0.2.0). Check the package's SHA-256 digest against the release's `SHA256SUMS` file before installing.

| System | Download | Reader |
| --- | --- | --- |
| Linux x64 | amd64 DEB or x86_64 RPM | Live lyrics or standalone |
| Linux ARM64 | arm64 DEB or aarch64 RPM | Standalone |
| Windows x64 | NSIS installer | Standalone |
| macOS | Universal app ZIP for Apple silicon and Intel | Standalone |
| Android 8 or later | Debug APK for testing only | Live lyrics or standalone |

**Genius browser sign-in is unavailable in these releases.** Existing tokens still work. You can read your own files without a Genius account.

On Android, update through Obtainium or install the APK over v0.2.0 or v0.2.1. These releases use the same signing key. GitHub Actions builds use temporary keys, so Android may reject an update from one of those builds. Uninstalling Liner removes your settings and local app data.

Windows builds lack a publisher signature. macOS builds use an ad hoc signature without notarization.

Packaging runs only on request. The [build workflow](.github/workflows/build.yml) uses standard GitHub-hosted runners and read-only repository access. The Windows job installs the package and opens the reader. The macOS job checks both architectures and opens the archived app on an Intel Mac.

## Build from source

### Linux desktop

Install Node.js 24 or newer, npm, stable Rust and the [Tauri 2 Linux prerequisites](https://v2.tauri.app/start/prerequisites/#linux), including WebKitGTK 4.1. Liner uses the session D-Bus for playback, `secret-tool` and an unlocked Secret Service keyring for Genius, `xdg-open` for browser links and Zenity for the live folder picker.

```sh
git clone https://github.com/pbjorklund/liner.git
cd liner
npm ci
npm run build
npm start
```

`npm start` runs the built desktop binary. Rebuild after changing the frontend or Rust code. On Omarchy and Hyprland, **Settings → Title bar → Automatic** hides system window controls. Choose **System** to restore them.

### Android test APK

After `npm ci`, use JDK 17, Gradle 8.11.1, Android SDK platform 36 and build tools 35.0.0. Set `JAVA_HOME` and `ANDROID_HOME` to your installations. Set `GRADLE_BIN` if Gradle is not on your path or in the Gradle wrapper cache.

```sh
npm run apk
```

The build checks the signature and prints the path to `android/build/outputs/apk/debug/Liner-debug.apk`. This is a debug build for testing on Android 8 or later. It uses the device's Android System WebView.

## When a song doesn't line up

**Wrong recording?** Use **Track options → Change match**. Liner remembers the Genius selection for that track. The **Genius** link in the top bar opens the selected song or searches for it if there is no match.

**Missing or late lyrics?** In Track options, choose a local timed `.lrc` file or use **Earlier**, **Later** and **Reset**. In Settings, **Connect folder** checks for changes on track switches and every 15 seconds. **Import folder** saves a local copy instead. Name files `Artist - Title.lrc` or use the numeric TIDAL track ID. A file selected for one song takes priority over a folder match.

**Missing notes?** Liner only numbers notes that match the text. A live version or a different transcription can change which notes match. In the standalone reader, scroll to the end and choose **Show unmatched notes** to read the rest. A repeated passage links back to the first copy of its note. Without lyrics, you can read all the notes on their own.

## Data and credentials

- The Linux x64 companion reads playback details from the player that is playing. On desktop and Android, Liner looks up timed lyrics on [LRCLIB](https://lrclib.net/) when playback changes or you select a song. It sends title and artist, plus album and duration when available. It skips the lookup when you have chosen a local file.
- Liner keeps up to 128 downloaded LRC entries on the device, separate from your files. It checks for changes by LRCLIB recording ID when available. If the server supplies an ETag or last-modified date, Liner can check without downloading the same text again. Otherwise it compares the returned text. A failed check leaves your saved copy in place. If Genius is offline, search for a previously saved title or artist in the standalone reader.
- During Linux playback, Liner reads saved annotations and song details first. When Genius supplies an album tracklist, Liner loads the current track before filling in the rest. The device keeps up to 768 song, match and album entries. Disconnecting Genius clears this cache, not your lyric files or timing adjustments.
- On Android, notification access lets Liner read media sessions. With Genius connected, it sends the current title and artist to Genius to find the song. The player name, playback position and embedded cover stay on the device. To remove cached lyrics and settings, clear Liner's storage in Android Settings. This also disconnects Genius.
- Artwork URLs come from the player or the selected music service.
- During sign-in, a Cloudflare Worker exchanges a short-lived authorization code with Genius. Liner never asks for your Genius password. Searches and requests for notes, songs and albums go directly from your device to Genius.
- Linux stores your access token in the login keyring. macOS uses Keychain and Windows uses Credential Manager. Android encrypts the token with a key from Android Keystore. **Disconnect** removes the saved token from this device.
- Opening the artwork viewer sends artist and album names to MusicBrainz and requests scans by release ID. Local lyrics and scans stay on the device.

## Development

[Check Liner](.github/workflows/checks.yml) runs TypeScript, browser tests, Rust formatting, Clippy and Rust tests on pull requests and pushes to `main`. It uses a standard Linux runner and skips private repositories. It does not package or publish the app.

Run `npm run build` before `npm test`. Set `CHROMIUM` to your Chrome or Chromium executable if it is not at `/usr/sbin/chromium`. For Android checks, pass the serial of a disposable emulator to `npm run apk -- --test-emulator emulator-5554`. This installs the debug build and its test APK on that emulator. It checks annotation metadata and Android Keystore with synthetic values. Set `LINER_TEST_APK=1` when running `npm test` to test recovery against the packaged web files.

For Rust tests, use an isolated session bus:

```sh
npm test
dbus-run-session -- cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

## Refresh the screenshots

The [capture script](scripts/shot.mjs) opens the built Linux companion, standalone desktop reader and Android web interface in Chromium. It uses local fixtures instead of real accounts or playback. See [website maintenance](docs/pages.md) for the capture steps and gallery checks.

## License

Liner is available under the [MIT + No Capture License (MITNC-1.1)](LICENSE). The [website fonts](site/fonts/) have their own licenses. The [cover photograph](docs/pages.md#update-the-artwork) is in the public domain. Liner's license does not grant rights to third-party lyrics, annotations or album artwork.
