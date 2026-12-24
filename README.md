# Liner

Read the notes behind a song while it plays. On Linux, Liner follows [SONE](https://github.com/lullabyX/sone) and lines up the current lyric with its [Genius](https://genius.com/) annotation. On Android, you can read at your own pace without connecting a player.

![Liner following Raid by Madvillain. A blue line connects the numbered lyric on the left to the live annotation on the right.](docs/screenshots/follow.png)

The screenshots use "Raid (feat. MED)" from *Madvillainy*. They show the desktop and Android interfaces with a short excerpt and simulated playback. The example notes are not quotes from Genius contributors.

## Listen on Linux

Start a song in SONE and open Liner in the same desktop session. You can leave Liner on a second monitor. As the track changes, it updates the artwork, title, release date and lyrics. Open **Settings** and save a [Genius client access token](https://genius.com/api-clients) to add annotations and song context.

- **Click a lyric** to seek in SONE. Each line has its own timestamp, even when several lines share a footnote.
- **Click a blue number or its annotation** to pin the passage without moving playback. A gold pin and dashed line mark your place. The live indicator keeps moving.
- **Scroll either column** to browse. Choose **Resume live** to bring the current lyric and note back together.
- **Open Track options** to correct a match, switch to **All notes**, or adjust the lyrics by 100 milliseconds at a time. Liner remembers the offset for that track.

![A pinned footnote stays gold while a different passage carries the live marker.](docs/screenshots/pin.png)

[Track options](docs/screenshots/options.png) · [All notes](docs/screenshots/notes.png) · [Settings](docs/screenshots/settings.png)

## Look inside the sleeve

Click the cover to open the artwork viewer. Use the arrows, the Left and Right keys, or a swipe to turn pages. Click the image to switch between fitting the window and showing it at its original size.

![The Madvillainy cover in Liner, with a vinyl edition selected and ten pages available.](docs/screenshots/artwork.png)

Liner starts with the player's cover. It looks up editions on [MusicBrainz](https://musicbrainz.org/) and lists approved scans from the [Cover Art Archive](https://coverartarchive.org/). A vinyl pressing might have a back cover, poster and labels for each side, while another edition might only have the front.

Choose a different edition, paste a specific MusicBrainz **release** URL under **Release link**, or use **Add scans** to browse your own JPEG, PNG or WebP files. Liner sorts local scans by filename. The [album description](docs/screenshots/album.png) opens separately under **About the album**.

## Read on Android

Search by song and artist, select a result, then open a plain text or LRC file to put notes directly below the passages they describe. You can also read a local file without a Genius account. Android does not follow or control the TIDAL app.

<p>
  <img src="docs/screenshots/android.png" width="40%" alt="Android reader showing expanded commentary below each annotated passage on Raid.">
  <img src="docs/screenshots/android-collapsed.png" width="40%" alt="The same song with the notes collapsed to show more lines.">
</p>

Notes start expanded. Tap a contributor's name to fold one note or use **Collapse all** and **Expand all**. The song summary scrolls away with the page. A narrow desktop window uses the same layout and still lets you click lyrics to seek.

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

**Missing notes?** With lyrics loaded, Liner only shows annotations it can match to the text. A different transcription or live version can change which notes appear. A repeated passage keeps its number. Without a lyrics file, the standalone reader can show notes on their own.

## Data and credentials

- Desktop reads playback details from SONE. It sends title, artist, album and duration to [LRCLIB](https://lrclib.net/) for timed lyrics, even when a local file takes display priority. Artwork URLs come from the player or the selected music service.
- Connecting Genius sends searches and song or album identifiers to Genius. Linux saves the token in the login keyring. Android encrypts it with a key from Android Keystore. **Disconnect** removes the saved token.
- Opening the artwork viewer sends artist and album names to MusicBrainz and requests scans by release ID. Local lyrics and scans stay on the device.

## Development

Run `npm run build` before `npm test`. The browser tests use Chromium at `/usr/sbin/chromium`. For Rust tests, use an isolated session bus:

```sh
npm test
dbus-run-session -- cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

The [screenshot script](scripts/shot.mjs) runs both built interfaces in Chromium with local data instead of a player, keyring or network. After building both clients, run `npm run screenshots -- /path/to/fixture.json /path/to/cover.jpg`. The fixture supplies `track`, `song`, `album`, `lrc` and `notes`, plus optional `artwork` listings. Use a track with a current annotation and an earlier one to show pinning. Keep private fixtures and credentials out of Git.
