package com.pbjorklund.liner;

import static org.junit.Assert.*;

import android.app.Instrumentation;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.Test;

public final class NowPlayingTest {
  private final Instrumentation test = InstrumentationRegistry.getInstrumentation();
  private final Context context = test.getTargetContext();

  void access(boolean grant) throws Exception {
    String component = new ComponentName(context, Listening.class).flattenToString();
    String command = "cmd notification " + (grant ? "allow_listener " : "disallow_listener ") + component;
    try (ParcelFileDescriptor.AutoCloseInputStream out = new ParcelFileDescriptor.AutoCloseInputStream(
             test.getUiAutomation().executeShellCommand(command))) {
      while (out.read() != -1) { /* wait for Android to finish */ }
    }
    for (int i = 0; i < 50 && NowPlaying.enabled(context) != grant; i++) SystemClock.sleep(100);
    assertEquals(grant, NowPlaying.enabled(context));
  }

  static void publish(MediaSession session, String title, int state, long position) {
    session.setMetadata(new MediaMetadata.Builder()
        .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, title)
        .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, "North Loop")
        .putString(MediaMetadata.METADATA_KEY_ALBUM, "Night Service")
        .putString(MediaMetadata.METADATA_KEY_MEDIA_ID, "fixture:" + title)
        .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, Bitmap.createBitmap(480, 480, Bitmap.Config.ARGB_8888))
        .putLong(MediaMetadata.METADATA_KEY_DURATION, 120000).build());
    session.setPlaybackState(new PlaybackState.Builder().setState(state, position, 1f).build());
    session.setActive(true);
  }

  private JSONObject awaitTrack(String title, boolean playing) throws Exception {
    for (int i = 0; i < 50; i++) {
      JSONObject value = NowPlaying.current(context, false);
      if (value != null && title.equals(value.getString("title")) && value.getBoolean("playing") == playing)
        return value;
      SystemClock.sleep(100);
    }
    throw new AssertionError("Synthetic session did not reach Liner");
  }

  static WebView web(MainActivity activity) {
    FrameLayout content = activity.findViewById(android.R.id.content);
    return (WebView) ((FrameLayout) content.getChildAt(0)).getChildAt(0);
  }

  void waitFor(MainActivity activity, String expression) throws Exception {
    for (int i = 0; i < 60; i++) {
      CompletableFuture<String> result = new CompletableFuture<>();
      test.runOnMainSync(() -> web(activity).evaluateJavascript(expression, result::complete));
      if ("true".equals(result.get(2, TimeUnit.SECONDS))) return;
      SystemClock.sleep(100);
    }
    throw new AssertionError(expression);
  }

  @Test(timeout = 45000)
  public void sessionsAreReadOnlyAfterAccessIsGranted() throws Exception {
    boolean original = NowPlaying.enabled(context);
    MediaSession session = new MediaSession(context, "Liner fixture");
    MainActivity activity = null;
    try {
      access(false);
      assertThrowsOff();
      activity = (MainActivity) test.startActivitySync(new Intent(context, MainActivity.class)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
      waitFor(activity, "!!document.querySelector('.now-playing nav')");
      MainActivity reader = activity;
      test.runOnMainSync(() -> test.callActivityOnPause(reader));
      access(true);
      // A refused read must fail the test, not count as an empty session list.
      assertNull(NowPlaying.current(context, true));
      publish(session, "Half Past Two", PlaybackState.STATE_PLAYING, 20000);
      test.runOnMainSync(() -> test.callActivityOnResume(reader));
      waitFor(activity, "document.querySelector('.now-playing')?.textContent.includes('Half Past Two') === true && !document.querySelector('.now-playing nav')");
      JSONObject song = awaitTrack("Half Past Two", true);
      assertEquals("North Loop", song.getString("artist"));
      assertEquals("Night Service", song.getString("album"));
      assertEquals("fixture:Half Past Two", song.getString("id"));
      assertTrue(song.getBoolean("positionKnown"));
      assertFalse(song.has("art"));
      waitFor(activity, "document.querySelector('.now-playing img')?.naturalWidth > 0");
      SystemClock.sleep(150);
      assertTrue(awaitTrack("Half Past Two", true).getLong("position") > song.getLong("position"));
      publish(session, "Half Past Two", PlaybackState.STATE_PAUSED, 42000);
      assertEquals(42000, awaitTrack("Half Past Two", false).getLong("position"));
      waitFor(activity, "document.querySelector('.time span')?.textContent === '0:42'");
      publish(session, "Gate", PlaybackState.STATE_PLAYING, 0);
      assertTrue(awaitTrack("Gate", true).getLong("position") < 5000);
      waitFor(activity, "document.querySelector('.now-playing')?.textContent.includes('Gate') === true");
      session.setActive(false);
      waitFor(activity, "document.body.textContent.includes('No song available')");
      access(false);
      assertThrowsOff();
      waitFor(activity, "!!document.querySelector('.now-playing nav')");
    } finally {
      session.release();
      if (activity != null) test.runOnMainSync(activity::finish);
      access(original);
    }
  }

  // When the reader opens in Bars, let it render before checking inline
  // notes in Lyrics. Keep the saved layout for the next song or WebView.
  void showLyrics(MainActivity activity) throws Exception {
    waitFor(activity, "(() => {const key = 'liner.bars.v1:layout';"
        + "if (localStorage.getItem(key) !== 'bars') return true;"
        + "if (!document.querySelector('.bar-word')) return false;"
        + "const lyrics = [...document.querySelectorAll('.bar-layout button')]"
        + ".find(button => button.textContent === 'Lyrics');"
        + "try {lyrics.click();} finally {localStorage.setItem(key, 'bars');}return true;})()");
  }

  private void toggleBars(MainActivity reader, boolean fromBars) throws Exception {
    waitFor(reader, "(() => {const button = [...document.querySelectorAll('.bar-layout button')]"
        + ".find(el => el.textContent === 'Bars');"
        + "if (!button || button.disabled || button.getAttribute('aria-pressed') !== '" + fromBars + "') return false;"
        + "const box = button.getBoundingClientRect();"
        + "if (box.width < 48 || box.height < 48 || box.top < 0 || box.bottom > innerHeight "
        + "|| document.elementFromPoint(box.x + 24, box.y + 24) !== button) return false;"
        + "button.click(); return true;})()");
  }

  @Test(timeout = 45000)
  public void barsToggleKeepsTheLocalFileAndPausedPosition() throws Exception {
    boolean original = NowPlaying.enabled(context);
    MediaSession session = new MediaSession(context, "Liner bars fixture");
    MainActivity reader = null;
    try {
      access(true);
      publish(session, "Evening", PlaybackState.STATE_PAUSED, 40000);
      reader = (MainActivity) test.startActivitySync(new Intent(context, MainActivity.class)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
      waitFor(reader, "document.querySelector('.now-playing h1')?.textContent === 'Evening'");
      waitFor(reader, "(() => {document.querySelector('.setup header button')?.click();"
          + "window.priorBars = localStorage.getItem('liner.bars.v1:layout');"
          + "const lines = Array.from({length: 50}, (_, i) => '[00:' + String(i).padStart(2, '0') + ']Cue ' + i);"
          + "const data = new DataTransfer();data.items.add(new File([lines.join('\\n')], 'local.lrc'));"
          + "const input = document.querySelector('input[type=file]');input.files=data.files;"
          + "input.dispatchEvent(new Event('change', {bubbles:true}));return true;})()");
      showLyrics(reader);
      String cue = "document.querySelector('.line[aria-current]')?.textContent === 'Cue 40'";
      waitFor(reader, cue + " && scrollY > 0");
      toggleBars(reader, false);
      waitFor(reader, "document.querySelector('.measure[aria-current]')?.textContent.includes('Cue 40') === true"
          + " && localStorage.getItem('liner.bars.v1:layout') === 'bars'");
      toggleBars(reader, true);
      waitFor(reader, cue + " && !document.querySelector('.bar-scroll')"
          + " && localStorage.getItem('liner.bars.v1:layout') === 'lyrics'");
      assertEquals(40000, awaitTrack("Evening", false).getLong("position"));
    } finally {
      session.release();
      if (reader != null) {
        MainActivity activity = reader;
        try {
          waitFor(activity, "(() => {const key = 'liner.bars.v1:layout';"
              + "if (window.priorBars === null) localStorage.removeItem(key);"
              + "else if (window.priorBars !== undefined) localStorage.setItem(key, window.priorBars);"
              + "return true;})()");
        } finally {
          test.runOnMainSync(activity::finish);
        }
      }
      access(original);
    }
  }

  // Replace only the online responses. Reads of the approved media session
  // still cross the installed app's JavascriptInterface and Android service.
  void connectFixture(MainActivity activity) throws Exception {
    waitFor(activity, "!!document.querySelector('.now-playing nav')");
    waitFor(activity, "(() => {"
        + "const native = window.LinerAndroid; window.lookups = [];"
        + "Object.defineProperty(window, 'LinerAndroid', {configurable:true, value:{"
        + "request(id, action, value) {"
        + "if (action === 'now_playing' || action === 'now_playing_enabled') "
        + "return native.request(id, action, value);"
        + "const reply = result => queueMicrotask(() => window.linerReply(id, result));"
        + "if (action === 'save') return reply(true);"
        + "if (action === 'search') {window.lookups.push(value);"
        + "if (value === 'North Loop Night Desk') return reply([]);"
        + "const title = value.replace(/^North Loop /, '');"
        + "return reply([{id:window.lookups.length, title, artist:'North Loop',url:'https://genius.com/'}]);}"
        + "if (action === 'song') return reply({description:'Summary ' + value});"
        + "if (action === 'notes') return reply([{id:Number(value),fragment:'Gate',body:'Note ' + value}]);"
        + "if (action === 'lyrics' && JSON.parse(value).track.title === 'Westbound') {"
        + "const q = JSON.parse(value), recording = {trackName:'Westbound',artistName:'North Loop',albumName:'Collection',duration:120};"
        + "if(q.search) return reply({candidates:[{...recording,id:65,hasSyncedLyrics:true,instrumental:false}]});"
        + "if(q.revision?.id===65) return reply({recording,id:65,syncedLyrics:'[00:00]Night\\n[00:15]Rain\\n[01:00]Light\\n[01:30]Train'});"
        + "return reply({id:64,plainLyrics:'Night\\nRain\\nLight\\nTrain'});}"
        + "if (action === 'lyrics') return reply({id:42,"
        + "syncedLyrics:'[00:00]Start\\n[00:15]Gate\\n[00:35]Tunnel\\n[00:40]End'});"
        + "return reply(null);}}});"
        + "document.querySelector('.setup header button')?.click();"
        + "document.querySelector('button[aria-label=Settings]').click();return true;})()");
    waitFor(activity, "!!document.querySelector('input[name=token]')");
    waitFor(activity, "(() => {const input = document.querySelector('input[name=token]');"
        + "input.value='fixture';input.form.requestSubmit();return true;})()");
    waitFor(activity, "!!document.querySelector('input[type=search]')");
  }

  @Test(timeout = 45000)
  public void readerFollowsSessionsWithoutTapping() throws Exception {
    boolean original = NowPlaying.enabled(context);
    MediaSession session = new MediaSession(context, "Liner reader fixture");
    MainActivity activity = null;
    try {
      access(false);
      activity = (MainActivity) test.startActivitySync(new Intent(context, MainActivity.class)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
      connectFixture(activity);
      MainActivity reader = activity;
      test.runOnMainSync(() -> test.callActivityOnPause(reader));
      access(true);
      publish(session, "Half Past Two", PlaybackState.STATE_PLAYING, 20000);
      test.runOnMainSync(() -> test.callActivityOnResume(reader));
      waitFor(reader, "document.querySelector('.summary p')?.textContent === 'Summary 1'");
      showLyrics(reader);
      waitFor(reader, "document.querySelector('.line[aria-current]')?.textContent === 'Gate'");
      waitFor(reader, "document.querySelector('.inline-note[aria-current] .body')?.textContent === 'Note 1'");
      waitFor(reader, "document.querySelector('.show-art img')?.naturalWidth > 0");
      publish(session, "Half Past Two", PlaybackState.STATE_PAUSED, 42000);
      waitFor(reader, "document.querySelector('.line[aria-current]')?.textContent === 'End'");
      publish(session, "Half Past Two", PlaybackState.STATE_PLAYING, 1000);
      waitFor(reader, "document.querySelector('.line[aria-current]')?.textContent === 'Start'");
      publish(session, "Gate", PlaybackState.STATE_PLAYING, 0);
      waitFor(reader, "document.querySelector('.summary p')?.textContent === 'Summary 2'");
      waitFor(reader, "document.querySelector('h1')?.textContent === 'Gate' && !document.body.textContent.includes('Note 1')");
      test.runOnMainSync(() -> test.callActivityOnPause(reader));
      waitFor(reader, "!document.querySelector('.time')");
      publish(session, "Skipped", PlaybackState.STATE_PLAYING, 0);
      SystemClock.sleep(1300);
      String edition = "Westbound (Studio) - 2014 Remaster";
      publish(session, edition, PlaybackState.STATE_PLAYING, 20000);
      awaitTrack(edition, true);
      test.runOnMainSync(() -> test.callActivityOnResume(reader));
      waitFor(reader, "document.querySelector('.summary p')?.textContent === 'Summary 3'");
      waitFor(reader, "document.querySelector('.song-heading h1')?.textContent === 'Westbound'");
      waitFor(reader, "window.lookups.join('|') === 'North Loop Half Past Two|North Loop Gate|North Loop Westbound'");
      showLyrics(reader);
      waitFor(reader, "document.querySelector('.line[aria-current]')?.textContent === 'Rain'");
      // The lyrics can render before the saved bar map has loaded.
      toggleBars(reader, false);
      waitFor(reader, "document.querySelector('.scheme')?.textContent === 'ABAB'");
      toggleBars(reader, true);
      access(false);
      waitFor(reader, "!!document.querySelector('.now-playing nav') && !document.querySelector('.summary')");
    } finally {
      session.release();
      if (activity != null) test.runOnMainSync(activity::finish);
      access(original);
    }
  }

  // A fresh WebView reads the installed app's cache. Simulate a connected
  // account without storing a token or allowing requests to reach a provider.
  private static final class OfflineAccount {
    private WebView web;
    volatile boolean unexpected;

    void install(WebView view) {
      web = view;
      view.removeJavascriptInterface("LinerAndroid");
      view.addJavascriptInterface(this, "LinerAndroid");
      view.setNetworkAvailable(false);
      view.reload();
    }

    @JavascriptInterface
    public void request(int id, String action, String value) {
      boolean connected = action.equals("connected");
      if (!connected && !action.equals("sign_in_ready") && !action.equals("now_playing_enabled"))
        unexpected = true;
      web.post(() -> web.evaluateJavascript("window.linerReply(" + id + "," + connected + ")", null));
    }
  }

  @Test(timeout = 45000)
  public void titleFallbackSurvivesClosingTheReaderAndReopeningOffline() throws Exception {
    boolean original = NowPlaying.enabled(context);
    MediaSession session = new MediaSession(context, "Liner restart fixture");
    MainActivity activity = null;
    try {
      access(false);
      Intent launch = new Intent(context, MainActivity.class)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
      activity = (MainActivity) test.startActivitySync(launch);
      connectFixture(activity);
      // Returning from Android Settings restarts the permission check.
      MainActivity reader = activity;
      test.runOnMainSync(() -> test.callActivityOnPause(reader));
      access(true);
      publish(session, "Night Desk", PlaybackState.STATE_PLAYING, 20000);
      awaitTrack("Night Desk", true);
      test.runOnMainSync(() -> test.callActivityOnResume(reader));
      waitFor(activity, "window.lookups.join('|') === 'North Loop Night Desk|Night Desk'");
      showLyrics(activity);
      waitFor(activity, "document.querySelector('.inline-note[aria-current] .body')?.textContent === 'Note 2'");
      waitFor(activity, "window.stored === true || (() => {const db = indexedDB.open('liner-lrclib');"
          + "db.onsuccess = () => {const tx = db.result.transaction('recordings');"
          + "const read = tx.objectStore('recordings').getAllKeys();"
          + "read.onsuccess = () => {window.stored = read.result.some(key => JSON.parse(key)[3] === 'Night Desk');};"
          + "db.result.close();};return false;})()");
      session.setActive(false);
      access(false);
      test.runOnMainSync(activity::finish);
      test.waitForIdleSync();
      activity = (MainActivity) test.startActivitySync(launch);
      waitFor(activity, "!!document.querySelector('.now-playing nav')");
      MainActivity reopened = activity;
      OfflineAccount account = new OfflineAccount();
      test.runOnMainSync(() -> account.install(web(reopened)));
      waitFor(activity, "!navigator.onLine && document.querySelector('.song-heading h1')?.textContent === 'Night Desk'");
      waitFor(activity, "document.querySelector('.summary p')?.textContent === 'Summary 2'");
      showLyrics(activity);
      waitFor(activity, "document.querySelector('.line')?.textContent === 'Start' && !document.querySelector('.time')");
      waitFor(activity, "document.querySelector('.inline-note .body')?.textContent === 'Note 2'");
      assertFalse(account.unexpected);
    } finally {
      session.release();
      if (activity != null) test.runOnMainSync(activity::finish);
      access(original);
    }
  }

  private void assertThrowsOff() throws Exception {
    try {
      NowPlaying.current(context, true);
      fail("read sessions without access");
    } catch (NowPlaying.Off expected) {
      // Access denied.
    }
  }

  @Test
  public void theAccessScreenIsTheSystemOne() {
    assertNotNull(context.getPackageManager().resolveActivity(NowPlaying.settings(), 0));
  }
}
