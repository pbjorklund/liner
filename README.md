# Liner

Follow a verse as it plays, or stop to read a footnote without pausing the song. Liner pairs lyrics with [Genius](https://genius.com/) annotations. It follows your music app on Linux x64, Windows x64 and Android. You can also read at your own pace on Linux, macOS, Windows and Android.

![The current lyric in gold on the left, aligned with the live note and its vote score on the right.](docs/screenshots/follow.png)

The screenshots show a source build and a fictional record, *Night Service* by North Loop. The notes, votes and editorial labels are examples. See [Download Liner](#download-liner) for the features in each release.

## First run

To read a local file, choose **Skip for now** in the [setup guide](docs/screenshots/setup.png). On Linux x64 and Windows x64 you can also follow timed lyrics without a Genius account. Reopen the guide in **Settings → Setup guide**.

For Genius notes, choose **Sign in with Genius** in the setup guide or Settings. Approve Liner in your browser on the same device, then return to the app. You don't need a developer account or API key. If you cancel or the three-minute window expires, start again in Liner.

Updating keeps your existing connection. Choose **Settings → Reconnect Genius** to switch accounts. If you already have a token, you can still choose **Use an existing token**.

## Listen on Linux

Start a song in [SONE](https://github.com/lullabyX/sone), Spotify or a browser tab and open Liner on the same Linux desktop. Liner follows the player that most recently started or resumed playback. If every player pauses, it keeps the last song open. Connect Genius in **Settings** for annotations and song details.

To stay with one player, choose it under **Settings → Playback source**. To switch back, choose **Whatever is playing**.

**Browser playback:** Play a song in the tab you want before choosing your browser. If the browser starts sharing another session, Liner waits for the selected one. Choose **Follow current tab** to switch. Chromium can identify separate sessions. Zen shares the site address, so Liner can tell sites apart but not two tabs on the same site. Liner remembers the player, not the tab. If the browser restarts under a new name, select it again.

## Follow playback on Windows

Liner opens in the live view on Windows x64. It uses [Windows media sessions](https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssessionmanager) on Windows 10 version 1809 or later and Windows 11. Choose **Playback source** to follow a particular app. A browser may publish only one session for several tabs. No browser extension is needed.

If Windows denies access or a player doesn't share a session, choose **Reader** to open a file or search manually. Choose **Follow** to return.

## Read along on desktop

- **Click a timed lyric** to seek if the player supports it. When a player doesn't share its position, you can still read the lyrics without a highlight.
- **Click a blue number or its annotation** to pin a passage without seeking. An italic line, pin and dashed connector mark your place. The live highlight keeps moving.
- **Read the score** beside a contributor's name. Green means a positive vote total, gray means zero and red means a negative total. A negative note gets a little dimmer until you pin it or playback reaches it. Blue numbers identify passages, not votes.
- **Verified** and **Accepted** describe the annotation, not its author or score. Liner shows these labels only when Genius reports them.
- **Scroll either column** to browse. Choose **Resume live** to bring the current lyric and note back together.
- **Switch layouts** in **Track options**. Choose [Inline](docs/screenshots/inline.png) for one column with collapsible notes or **Two columns** to read them side by side. Both follow playback. If you scroll away, switching layouts keeps your reading position until you choose **Resume live**.
- **Open Track options** to correct a match, switch to **All notes**, or adjust the lyrics by 100 milliseconds at a time. Liner remembers the offset for that track.

![A dashed connector marks pinned footnote 2 while playback advances to footnote 3.](docs/screenshots/pin.png)

[Track options](docs/screenshots/options.png) · [All notes](docs/screenshots/notes.png) · [Settings](docs/screenshots/settings.png)

## Read a verse in bars

Choose **Track options → Bars** on Linux or Windows or **Bars** above the lyrics in the standalone or Android reader. Liner remembers this layout for the next song with timed lyrics.

The BPM and meter above the grid follow the current beat. Liner uses tempo tags from the lyric file or Linux player when available. **Estimated changes** means the timing of repeated phrases suggests a tempo change across several bars. Double-time delivery alone doesn't mean the beat got faster. If there's too little timing information, Liner starts at 120 BPM and labels it **Default**.

To check the beat against a recording, choose **Edit bars → Find beats**. Open a local copy of the same version, up to 64 MiB and 10 minutes long. Liner uses the selected meter and looks for rhythmic accents in the file. It doesn't listen to your player, use the microphone, play the file or upload it.

Check the first downbeat and each tempo change. A map can fit the drums but count in half time or start on the wrong beat. Choose **Use this map** or **Replace beat map**, then **Save bars**. Liner saves the map on this device, not the audio or its filename. Your word and rhyme edits stay. If the beat is unclear, Liner keeps your current map.

To correct drift, open **Edit bars → Correct drift or change meter** and mark a later beat. Choose **New tempo or meter** to set a change on the first beat of a bar. The time between marks sets the tempo. **Half** and **Double** change the count without moving the marks. **Use automatic timing** returns to the lyric and player timing without losing word edits.

Each row is one bar. The columns are beats. When the player shares its position, a silent marker follows the beat even between lyrics. With reduced motion, only the beat highlight moves. Read syllables from left to right, following a split word across the downbeat. For example, **pa-** can land at the end of one bar and **per** at the start of the next. Instrumental bars stay blank. If a syllable has an end time, a faint tint shows a hold across bars without repeating the word.

On phones, each bar fits on one line. Liner narrows the text in crowded beats so you never have to scroll sideways. **Edit bars → Zoom** enlarges the lyrics where there's room.

Above the grid, **ABAB** means the first and third lines rhyme, as do the second and fourth. **AABB** marks two couplets. The underline follows the current lyric line, even when it crosses a bar. A dash means Liner found no clear partner for that ending.

Select a colored word to see which sounds match. Select it again to cycle through overlapping patterns, including internal rhymes, repeated phrases, alliteration and shared vowel sounds. Dotted underlines mark repetition. Choose **Edit bars → Suggest near rhymes** to show less certain matches with dashed underlines. Use the left and right arrows to move between matches without seeking. Press Escape or choose **Resume live** to follow playback again.

Liner matches LRCLIB word times to the displayed lyrics even when punctuation or line times differ slightly. It skips uncertain matches and keeps your edits and embedded LRC timestamps. For longer songs, it checks the tempo against repeated phrases across the recording.

For a repeated phrase, Liner can estimate missing syllable starts from timed repetitions in the same recording. It fits that rhythm between known starts. If the repetitions disagree, it uses pronunciation, stress and the pace of nearby words instead. Estimates can differ from the performance. They never become saved corrections.

If a syllable has no end time, the highlight follows the next nearby syllable or turns off before a long gap. Only a supplied or marked end can show a hold across bars.

In **Edit bars → Mark hits**, select a syllable to check its estimated start. Split or join syllables, tap along, or enter a time and choose **Set hit**. Choose **Save bars** to keep your corrections. Plain text needs a mark before you can place it in a bar.

English rhyme suggestions use a dictionary on your device. If a word sounds different in the recording, choose its pronunciation or select the words and choose **Link selected**. Use **Manual** for other languages. Liner does not record audio or send lyrics for analysis.

**Edit bars → Reset track** removes the recording's beat map and corrections. **Settings → Clear bar maps** removes them for all songs on this device. **Clear downloaded lyrics** removes cached lyrics and their word timings, not your bar maps. Your files stay unchanged.

## Read from the couch

In the live desktop view, choose **Settings → Enter TV mode**. Liner fills the screen with large type. As on desktop, the highlight starts at the top. Once the highlight reaches a quarter of the way down, the lyrics scroll to keep it there. On desktop, the note heading follows the same line. The cover, track details and current note sit beside it. When a line has no annotation, the last note stays visible.

![Liner in TV mode with the current line highlighted beside the cover and annotation.](docs/screenshots/tv.png)

**Previous** and **Next** sit under the note heading. They change the note, not the song. Use **Left** and **Right** to browse notes, or **Up** and **Down** to scroll a long note. Browsing pins the note without pausing playback. Press **Enter** to resume following the music, or **Esc** to return to the desktop reader.

## Look inside the sleeve

Click the cover to open the artwork viewer. Use the arrows, the Left and Right keys, or a swipe to turn pages. Click the image to switch between fitting the window and showing it at its original size.

![The Night Service cover with a vinyl edition selected in the artwork viewer.](docs/screenshots/artwork.png)

Liner starts with the player's cover. It looks up editions on [MusicBrainz](https://musicbrainz.org/) and lists approved scans from the [Cover Art Archive](https://coverartarchive.org/). A vinyl pressing might have a back cover, poster and labels for each side, while another edition might only have the front.

Choose a different edition, paste a specific MusicBrainz **release** URL under **Release link**, or use **Add scans** to browse your own JPEG, PNG or WebP files. Liner sorts local scans by filename. The [album description](docs/screenshots/album.png) opens separately under **About the album**.

If MusicBrainz is busy or asks you to wait, Liner shows the delay when available. **Retry** repeats the failed lookup. If the edition list is incomplete, **Search editions** starts a fresh search. You can still add your own scans.

### Open the album elsewhere

Choose **About the album → Find album links**. Liner checks MusicBrainz for an album by that artist. **Open on** takes you to a matching album on TIDAL, Spotify or Qobuz. If a link is missing or editions disagree, **Search** sends the artist and album title to the service you choose. Playback and sign-in stay in that service.

## Read without a player

With Genius connected, search by artist and title and choose a result. If Genius is offline, search for a previously saved title or artist. Liner displays saved lyrics first and checks LRCLIB for updates in the background. Each note appears below the passage it explains. If LRCLIB has only plain text, you can read it with the notes without a playback highlight. You can also open your own TXT or LRC file. Local files work without a Genius account.

![The standalone desktop reader shows the song summary and an uninterrupted column of lyrics and notes.](docs/screenshots/reader.png)

Choose [Collapse all](docs/screenshots/reader-collapsed.png) for an uninterrupted view of the words. macOS and Linux ARM64 open this reader by default. On Linux x64 and Windows x64, start Liner with `--reader` to open it directly.

## Listen on Android

Choose **Allow** and grant notification access to **Liner now playing** in Android Settings. Liner reads the song and playback position from your player. It doesn't read notification content, send alerts, use the microphone or control playback. Choose **Not now** to search by hand. You can change access later under **Settings → Manage notification access**.

With Genius connected, start a song in your music app and open Liner. It opens a clear match automatically and switches songs as you listen. If you leave Liner, it picks up the current song when you return. If the match is uncertain, choose a recording from the results. **Search results** lets you browse without reopening the same song. Liner follows the next track automatically.

If nothing is playing when you reopen Liner, it shows the last song you opened with saved lyrics or notes. Liner reads that copy from your device without sending the song or your previous search to a service. Choose **Refresh song** to check Genius and LRCLIB for updates, or **Search results** to choose another song. Clearing saved songs or disconnecting Genius removes the bookmark.

When the player shares its position, Liner highlights the current line in timed lyrics. Scroll to read at your own pace and tap **Resume live** to catch up. Without Genius, you can still see the current song and open a local file.

Tap **Bars** to see the beats. Tap **Bars** again or choose **Lyrics** to return to the words and notes. Liner remembers your choice. You can also switch **Settings → Show timed lyrics in bars** on or off before opening a song.

<p>
  <img src="docs/screenshots/android.png" width="40%" alt="The Android reader shows each note below its passage.">
  <img src="docs/screenshots/android-collapsed.png" width="40%" alt="The same song with the notes collapsed to show more lines.">
</p>

Notes start expanded. Tap a contributor's name to fold one note or use **Collapse all** and **Expand all**. The song summary scrolls away with the page. A narrow desktop window uses the same layout and still lets you click lyrics to seek.

### Android Auto (experimental)

On Android 9 or later, grant notification access and turn on **Settings → Show lyrics on Android Auto** on your phone while parked. Sharing is off by default. Start a song in your music app. If Liner appears on the car display, open **Liner → Lyrics**. Keep using your music app for playback. Liner doesn't check whether the car is moving. Read only while parked.

Liner sends up to four consecutive lines in the first two rows. **Now** marks the current line and changes to **Paused** when you pause. Tap either lyric row for song details. A short Genius note appears below the lyrics when it matches the current line.

Android Auto controls how many rows fit. Google designed the [Android Auto media interface](https://developer.android.com/training/cars/media) for audio players. Liner doesn't play music, so Android Auto may not list it or show all the rows. Android Auto can also hide [apps installed outside trusted stores](https://developer.android.com/training/cars/testing#unknown-sources), including APKs from Obtainium.

Anyone in the car can see those details, including lines from a timed file you open for that song. Keep the phone reader open in the background to use a local file. With Genius connected, the car reader can also use songs saved on your phone and look up missing lyrics and notes, even with the phone reader closed. It doesn't save new songs or change your bookmark. Turn the setting off to stop sharing.

## Download Liner

Choose your package from [Liner v0.6.0](https://github.com/pbjorklund/liner/releases/tag/v0.6.0). Check the package's SHA-256 digest against the release's `SHA256SUMS` file before installing.

| System | Download | Reader |
| --- | --- | --- |
| Linux x64 | amd64 DEB or x86_64 RPM | Live lyrics or standalone |
| Linux ARM64 | arm64 DEB or aarch64 RPM | Standalone |
| Windows x64 | NSIS installer | Live lyrics or standalone |
| macOS | Universal app ZIP for Apple silicon and Intel | Standalone |
| Android 8 or later | Debug APK for testing only | Live lyrics or standalone |

If you see **Browser sign-in is unavailable in this build** in v0.3.0, update to v0.6.0 and open Settings.

On Android, update through Obtainium or install the APK over v0.2.0, v0.2.1, v0.2.2, v0.3.0, v0.3.1, v0.3.2, v0.4.0, v0.4.1, v0.4.2 or v0.5.0. These releases use the same signing key. GitHub Actions builds use temporary keys, so Android may reject an update from one of those builds. Uninstalling Liner removes your settings and local app data.

Windows builds lack a publisher signature. macOS builds use an ad hoc signature without notarization.

Packaging runs only on request. The [build workflow](.github/workflows/build.yml) uses standard GitHub-hosted runners and read-only repository access. The Windows job installs the package and checks that both views open. It doesn't test playback. The macOS job checks both architectures and opens the archived app on an Intel Mac.

## Build from source

Desktop and Android builds use the public [sign-in service](docs/genius.md) by default. No Genius credentials are needed to build Liner.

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

### Windows x64

Install Node.js 24 or newer, stable Rust and the [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows), including the C++ build tools and WebView2. Run `npm ci`, then `npm run build`. Open `src-tauri\target\debug\liner.exe`. To build the NSIS installer, run `npm run bundle -- --bundles nsis -- --locked`.

### Android test APK

After `npm ci`, use JDK 17, Gradle 9.9.4, Android SDK platform 37.0 and build tools 37.0.0. Set `JAVA_HOME` and `ANDROID_HOME` to your installations. Set `GRADLE_BIN` if Gradle is not on your path or in the Gradle wrapper cache.

```sh
npm run apk
```

The build runs Android lint, checks the signature and prints the path to `android/build/outputs/apk/debug/Liner-debug.apk`. This is a debug build for testing on Android 8 or later. It uses the device's Android System WebView.

## When a song doesn't line up

**Wrong recording?** Liner checks the artist and title, allowing for guest credits and labels such as "(Studio)" and "2014 Remaster". It keeps live takes, demos and remixes distinct. To pick a different recording on desktop, use **Track options → Change match**. Liner remembers the Genius selection for that track. The **Genius** link in the top bar opens the selected song or searches for it if there is no match.

**Only the first verse?** Lines without timestamps remain visible, but only timed lines can follow playback. If LRCLIB returns a longer plain version of the same recording, Liner uses the extra lines only when the opening text agrees line for line. An incomplete update won't replace a saved copy with just its opening lines. If the source itself ends early, open your own file.

**Missing or late lyrics?** Genius supplies annotations, not the lyrics. If LRCLIB has no timing for the album track, Liner checks other editions by artist, title and duration. If two versions fit equally well, Liner keeps the album text rather than guessing. In Track options, choose a local timed `.lrc` file or use **Earlier**, **Later** and **Reset**. On Linux, **Settings → Connect folder** checks for changes on track switches and every 15 seconds. **Import folder** saves a local copy instead. Name files `Artist - Title.lrc` or use the numeric TIDAL track ID. A file selected for one song takes priority over a folder match.

**Missing notes?** Liner only numbers notes that match the text. A live version or a different transcription can change which notes match. In the standalone reader, scroll to the end and choose **Show unmatched notes** to read the rest. A repeated passage links back to the first copy of its note. Without lyrics, you can read all the notes on their own.

## Data and credentials

- **Playback.** Linux x64 reads desktop media controls (MPRIS). On Windows, Liner checks which apps have active media sessions, then reads the selected session's song details, timeline and thumbnail. Liner remembers a fixed player choice on your device. Browser session identifiers stay in memory. Liner doesn't send tab addresses or playback positions to Genius or LRCLIB.
- **Android.** Notification access lets Liner read media sessions. With Genius connected, it sends the playing song's title and artist to Genius to find a match. The player name, playback position and embedded cover stay on the device. Liner excludes its app data from Android backups and device transfers. To remove all local data, including the Genius connection and settings, clear Liner's storage in Android Settings.
- **Lyrics.** When you select a recording or playback changes, Liner asks [LRCLIB](https://lrclib.net/) for lyrics by title and artist, plus album and duration when available. It skips that lookup for local lyrics. Liner keeps up to 128 downloaded recordings on the device. It checks for updates by recording ID when possible, using the server's ETag or last-modified date if available. A failed check leaves your copy in place.
- **Annotations.** Searches, song IDs and album IDs go directly to Genius. Liner displays saved notes and summaries first. It saves notes for the songs you open, including those matched during playback. You can reopen them offline after a restart. Liner keeps up to 768 song, match and album entries on this device. Opening one track does not download the rest of the album.
- **Artwork and links.** The player or Genius can supply a cover image address. Opening the viewer sends the artist and album title to MusicBrainz and requests scans by release ID from Cover Art Archive. **Find album links** sends the same names to MusicBrainz. Only the service you open receives its album ID or your search. Local scans and lyric files stay on the device.
- **Credentials.** For browser sign-in, a Cloudflare Worker exchanges a one-time code with Genius. Liner checks access by searching Genius for `Liner`. Liner never asks for your Genius password. Linux stores the token in the login keyring, macOS in Keychain and Windows in Credential Manager. Android encrypts it with a key from Android Keystore.

**Settings → Disconnect** removes the token and saved Genius data from this device. Downloaded lyrics and your files stay. **Settings → Clear saved songs** removes downloaded lyrics, matches, notes and album details without disconnecting Genius. Your files, imported library and timing adjustments stay. Choose **Forget library** to remove an imported copy, or **Remove** in Track options to forget a file for one song.

## Development

[Check Liner](.github/workflows/checks.yml) runs TypeScript, browser tests, Rust formatting, Clippy and Rust tests on pull requests and pushes to `main`. It uses a standard Linux runner and skips private repositories. It does not package or publish the app.

Run `npm run build` before `npm test`. Set `CHROMIUM` to your Chrome or Chromium executable if it is not at `/usr/sbin/chromium`. For Android checks, pass the serial of a disposable emulator to `npm run apk -- --test-emulator emulator-5554`. This installs the debug build and its test APK on that emulator. It checks annotation metadata and Android Keystore with synthetic values. Set `LINER_TEST_APK=1` when running `npm test` to test recovery against the packaged web files.

The Android Auto tests use a synthetic player and Android's media browser on the emulator. They check the rows Liner supplies. To check whether Android Auto lists Liner and updates the display, you need an Android Auto host connected to the [Desktop Head Unit](https://developer.android.com/training/cars/testing/dhu) or a parked car. Google requires [voice playback](https://developer.android.com/training/cars/media/voice-actions) for media apps. Liner leaves those commands to your player.

The APK build treats lint warnings as errors. Three checks have local exceptions. The manifest excludes the voice playback check because Liner has no playable items. The [media browser](https://developer.android.com/training/cars/media/configure-manifest) checks the caller's package, UID and signing certificate instead of requiring a shared permission. Both readers need JavaScript, but only scripts from the APK can run in their WebViews.

For Rust tests, use an isolated session bus:

```sh
npm test
dbus-run-session -- cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

Run `npm run test:bars:coverage` to measure coverage of the Bars timing, layout, editing and rhyme calculations. The report excludes the browser UI. Run `npm test` after building to exercise the editor and playback on desktop and phone layouts.

For a local Bars preview with synthetic lyrics, set `LINER_BARS_SHOTS` to an existing output directory and run `node --test tests/bars.test.mjs tests/bar-patterns.test.mjs` after building the web assets. The phone preview uses the Android web entry point in Chromium.

### Check Windows playback

Use an empty, disposable Windows desktop with media services. Never run this test in a personal listening session. From PowerShell, after building the web assets:

```powershell
$env:LINER_DISPOSABLE_WINDOWS = '1'
try {
  cargo test --locked --manifest-path src-tauri/Cargo.toml windows_media_fixture -- --ignored
} finally {
  Remove-Item Env:LINER_DISPOSABLE_WINDOWS
}
```

The fixture publishes silent controls and checks pause, position, seek and rejection of an old seek after a track change. Separately, verify the installed app on Windows 10 and 11. Check which players share metadata and a clock, whether seeking works, and what happens when another session starts or all players pause. Use test accounts and permitted media only.

## Refresh the screenshots

The [capture script](scripts/shot.mjs) opens the built Linux companion, standalone desktop reader and Android web interface in Chromium. It uses local fixtures instead of real accounts or playback. See [website maintenance](docs/pages.md) for the capture steps and gallery checks.

## License

Liner is available under the [MIT + No Capture License (MITNC-1.1)](LICENSE). The [website fonts](site/fonts/) have their own licenses. The [cover photograph](docs/pages.md#update-the-artwork) is in the public domain. Liner's license does not grant rights to third-party lyrics, annotations or album artwork.
