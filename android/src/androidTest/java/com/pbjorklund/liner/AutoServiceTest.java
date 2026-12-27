package com.pbjorklund.liner;

import static android.media.session.PlaybackState.STATE_PAUSED;
import static android.media.session.PlaybackState.STATE_PLAYING;
import static org.junit.Assert.*;

import android.app.Instrumentation;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.XmlResourceParser;
import android.media.browse.MediaBrowser;
import android.media.browse.MediaBrowser.MediaItem;
import android.media.session.MediaController;
import android.media.session.MediaSession;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Bundle;
import android.os.Process;
import android.os.SystemClock;
import android.service.media.MediaBrowserService;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.IOException;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.URI;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.Test;
import org.xmlpull.v1.XmlPullParser;

/** Android's real MediaBrowser protocol with a synthetic player, no Google account or projection. */
public final class AutoServiceTest {
  private final Instrumentation test = InstrumentationRegistry.getInstrumentation();
  private final Context context = test.getTargetContext();
  private final ComponentName service = new ComponentName(context, AutoService.class);
  private final NowPlayingTest player = new NowPlayingTest();
  private MediaBrowser browser;

  @Test
  public void installedAppDeclaresOnlyMediaAndChecksTheCaller() throws Exception {
    PackageManager pm = context.getPackageManager();
    String pkg = context.getPackageName();
    Bundle metadata = pm.getApplicationInfo(pkg, PackageManager.GET_META_DATA).metaData;
    assertEquals(R.drawable.auto_lyrics, metadata.getInt("androidx.car.app.TintableAttributionIcon"));
    int xml = metadata.getInt("com.google.android.gms.car.application");
    try (XmlResourceParser reader = context.getResources().getXml(xml)) {
      assertEquals(XmlPullParser.START_DOCUMENT, reader.next());
      assertEquals(XmlPullParser.START_TAG, reader.nextTag());
      assertEquals("automotiveApp", reader.getName());
      assertEquals(XmlPullParser.START_TAG, reader.nextTag());
      assertEquals("uses", reader.getName());
      assertEquals("media", reader.getAttributeValue(null, "name"));
      assertEquals(XmlPullParser.END_TAG, reader.nextTag());
      assertEquals(XmlPullParser.END_TAG, reader.nextTag());
    }
    Intent intent = new Intent(MediaBrowserService.SERVICE_INTERFACE).setPackage(pkg);
    List<ResolveInfo> matches = pm.queryIntentServices(intent, 0);
    assertEquals(1, matches.size());
    assertEquals(service.getClassName(), matches.get(0).serviceInfo.name);
    assertTrue(matches.get(0).serviceInfo.exported);
    assertFalse(AutoService.allowed(context, "com.google.android.projection.gearhead", Process.myUid()));
    assertFalse(AutoService.allowed(context, pkg, Process.SYSTEM_UID));
    assertFalse(AutoService.allowed(context, "unrelated.app", Process.myUid()));
  }

  private void connect(Bundle hints) throws Exception {
    CompletableFuture<String> ready = new CompletableFuture<>();
    test.runOnMainSync(() -> {
      browser = new MediaBrowser(context, service, new MediaBrowser.ConnectionCallback() {
        @Override public void onConnected() { ready.complete(browser.getRoot()); }
        @Override public void onConnectionFailed() { ready.completeExceptionally(new AssertionError("Refused")); }
      }, hints);
      browser.connect();
    });
    ready.get(8, TimeUnit.SECONDS);
  }

  private static final class Page extends MediaBrowser.SubscriptionCallback {
    private final LinkedBlockingQueue<List<MediaItem>> events = new LinkedBlockingQueue<>();

    @Override public void onChildrenLoaded(String parent, List<MediaItem> rows) { events.add(rows); }

    List<MediaItem> next() throws Exception {
      List<MediaItem> rows = events.poll(8, TimeUnit.SECONDS);
      assertNotNull("No browser update", rows);
      for (MediaItem row : rows) {
        assertFalse(row.isPlayable());
        assertNull(row.getDescription().getMediaUri());
      }
      return rows;
    }

    MediaItem waitFor(String expected) throws Exception {
      long end = SystemClock.elapsedRealtime() + 10000;
      do {
        List<MediaItem> rows = next();
        if (!rows.isEmpty() && expected.contentEquals(rows.get(0).getDescription().getTitle()))
          return rows.get(0);
      } while (SystemClock.elapsedRealtime() < end);
      throw new AssertionError("Missing reader state: " + expected);
    }
  }

  private Page subscribe(String id) {
    Page page = new Page();
    test.runOnMainSync(() -> browser.subscribe(id, page));
    return page;
  }

  private void disconnect() {
    test.runOnMainSync(() -> {
      if (browser != null) browser.disconnect();
      browser = null;
    });
  }

  @Test(timeout = 30000)
  public void noHistorySuggestionsOrPlayableItems() throws Exception {
    for (String key : new String[]{ MediaBrowserService.BrowserRoot.EXTRA_RECENT,
        MediaBrowserService.BrowserRoot.EXTRA_SUGGESTED, MediaBrowserService.BrowserRoot.EXTRA_OFFLINE }) {
      Bundle hints = new Bundle();
      hints.putBoolean(key, true);
      try {
        connect(hints);
        assertTrue(subscribe(browser.getRoot()).next().isEmpty());
        assertTrue(subscribe(AutoScreen.LIVE).next().isEmpty());
      } finally {
        disconnect();
      }
    }
  }

  private Page open() throws Exception {
    connect(null);
    List<MediaItem> tabs = subscribe(browser.getRoot()).next();
    assertEquals(1, tabs.size());
    MediaItem lyrics = tabs.get(0);
    assertEquals("Lyrics", lyrics.getDescription().getTitle().toString());
    assertTrue(lyrics.isBrowsable());
    assertEquals("android.resource", lyrics.getDescription().getIconUri().getScheme());
    assertNotNull(context.getDrawable(R.drawable.auto_lyrics));
    assertTrue(subscribe("unknown").next().isEmpty());
    return subscribe(lyrics.getMediaId());
  }

  private void assertPlayerOwnsAudio(MediaSession session) {
    List<MediaController> active = context.getSystemService(MediaSessionManager.class)
        .getActiveSessions(new ComponentName(context, Listening.class));
    assertEquals(1, active.size());
    assertEquals(session.getSessionToken(), active.get(0).getSessionToken());
    PlaybackState state = new MediaController(context, browser.getSessionToken()).getPlaybackState();
    assertEquals(PlaybackState.STATE_NONE, state.getState());
    assertEquals(0, state.getActions());
  }

  private MainActivity enableWithFile() throws Exception {
    MainActivity phone = (MainActivity) test.startActivitySync(new Intent(context, MainActivity.class)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
    player.waitFor(phone, "document.querySelector('.now-playing h1')?.textContent === 'Courier'");
    player.waitFor(phone, "(() => {document.querySelector('.setup header button')?.click();"
        + "document.querySelector('button[aria-label=Settings]').click();return true;})()");
    player.waitFor(phone, "document.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'false'");
    player.waitFor(phone, "(() => {document.querySelector('[role=switch]').click();return true;})()");
    player.waitFor(phone, "document.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'true'");
    player.waitFor(phone, "(() => {document.querySelector('button[aria-label=Settings]').click();"
        + "const file = new File(['[00:00]Opening\\n[00:15]Station\\n[00:40]End'], 'private.lrc');"
        + "const dt = new DataTransfer();dt.items.add(file);const input = document.querySelector('input[type=file]');"
        + "input.files=dt.files;input.dispatchEvent(new Event('change', {bubbles:true}));return true;})()");
    player.showLyrics(phone);
    player.waitFor(phone, "document.querySelector('.line[aria-current]')?.textContent === 'Station'");
    return phone;
  }

  @Test(timeout = 60000)
  public void carFollowsALocalFileWhenThePhonePausesWithoutOwningPlayback() throws Exception {
    boolean original = NowPlaying.enabled(context);
    SharedPreferences settings = AutoLink.settings(context);
    boolean enabled = settings.getBoolean(AutoLink.ENABLED, false);
    MediaSession session = new MediaSession(context, "Synthetic car player");
    MainActivity phone = null;
    try {
      assertFalse(context.getSharedPreferences("genius", Context.MODE_PRIVATE).contains("secret"));
      assertTrue(settings.edit().remove(AutoLink.ENABLED).commit());
      player.access(true);
      NowPlayingTest.publish(session, "Courier", STATE_PLAYING, 20000);
      Page live = open();
      live.waitFor("Android Auto is off");
      assertPlayerOwnsAudio(session);
      phone = enableWithFile();
      MainActivity activity = phone;
      test.runOnMainSync(() -> test.callActivityOnPause(activity));
      MediaItem cue = live.waitFor("Station");
      assertTrue(cue.isBrowsable());
      assertEquals("Courier · North Loop", cue.getDescription().getSubtitle().toString());
      Page song = subscribe(cue.getMediaId());
      List<MediaItem> detail = song.next();
      assertEquals("Courier", detail.get(0).getDescription().getTitle().toString());
      assertEquals("Night Service", detail.get(1).getDescription().getSubtitle().toString());
      assertEquals("Station", detail.get(2).getDescription().getTitle().toString());
      NowPlayingTest.publish(session, "Courier", STATE_PAUSED, 45000);
      assertTrue(live.waitFor("End").getDescription().getSubtitle().toString().startsWith("Paused"));
      NowPlayingTest.publish(session, "Courier", STATE_PLAYING, 1000);
      live.waitFor("Opening");
      assertPlayerOwnsAudio(session);
      NowPlayingTest.publish(session, "Other", STATE_PLAYING, 1000);
      assertEquals("Other · North Loop", live.waitFor("Connect Genius in Liner when parked")
          .getDescription().getSubtitle().toString());
      session.setActive(false);
      live.waitFor("Waiting for music");
      player.access(false);
      live.waitFor("Notification access is off");
      test.runOnMainSync(() -> test.callActivityOnResume(activity));
      player.waitFor(phone, "(() => {document.querySelector('button[aria-label=Settings]').click();return true;})()");
      player.waitFor(phone, "document.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'true'");
      player.waitFor(phone, "(() => {document.querySelector('[role=switch]').click();return true;})()");
      live.waitFor("Android Auto is off");
      assertFalse(settings.getBoolean(AutoLink.ENABLED, true));
      assertTrue(AutoLink.selection().isEmpty());
    } finally {
      disconnect();
      session.release();
      if (phone != null) test.runOnMainSync(phone::finish);
      assertTrue(settings.edit().putBoolean(AutoLink.ENABLED, enabled).commit());
      player.access(original);
    }
  }

  // Reject unexpected provider requests before DNS or a connection. Only this
  // instrumented process is affected, and only while a synthetic token exists.
  private static final class NoNetwork extends ProxySelector {
    final LinkedBlockingQueue<Boolean> attempts = new LinkedBlockingQueue<>();
    final CountDownLatch release;

    NoNetwork() { this(false); }
    NoNetwork(boolean hold) { release = new CountDownLatch(hold ? 1 : 0); }

    @Override public List<Proxy> select(URI uri) {
      attempts.add(true);
      try {
        if (!release.await(10, TimeUnit.SECONDS)) throw new AssertionError("Lookup never released");
      } catch (InterruptedException stopped) {
        Thread.currentThread().interrupt();
      }
      throw new SecurityException("Unexpected connection");
    }
    @Override public void connectFailed(URI uri, SocketAddress address, IOException error) {}
  }

  private void saveFixture(MediaSession session) throws Exception {
    player.access(false);
    MainActivity phone = (MainActivity) test.startActivitySync(new Intent(context, MainActivity.class)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
    try {
      player.connectFixture(phone);
      // Returning from Android Settings restarts the permission check.
      test.runOnMainSync(() -> test.callActivityOnPause(phone));
      player.access(true);
      NowPlayingTest.publish(session, "Shuttle", STATE_PLAYING, 20000);
      test.runOnMainSync(() -> test.callActivityOnResume(phone));
      player.showLyrics(phone);
      player.waitFor(phone, "document.querySelector('.inline-note[aria-current] .body')?.textContent === 'Note 1'");
      player.waitFor(phone, "(() => {if (window.savedForCar) return true;"
          + "const db = indexedDB.open('liner-lrclib');db.onsuccess = () => {"
          + "const query = db.result.transaction('recordings').objectStore('recordings').getAllKeys();"
          + "query.onsuccess = () => {window.savedForCar = query.result.some(k => JSON.parse(k)[3] === 'Shuttle');};"
          + "db.result.close();};return false;})()");
    } finally {
      test.runOnMainSync(phone::finish);
      test.waitForIdleSync();
    }
  }

  @Test(timeout = 45000)
  public void coldBrowserReadsPhoneCacheWithoutNetworkAndStopsOnDisconnect() throws Exception {
    SharedPreferences prefs = context.getSharedPreferences("genius", Context.MODE_PRIVATE);
    assertTrue(prefs.getAll().isEmpty());
    SharedPreferences settings = AutoLink.settings(context);
    boolean original = NowPlaying.enabled(context);
    boolean enabled = settings.getBoolean(AutoLink.ENABLED, false);
    MediaSession session = new MediaSession(context, "Liner offline fixture");
    NoNetwork guard = new NoNetwork();
    ProxySelector originalProxy = ProxySelector.getDefault();
    try {
      ProxySelector.setDefault(guard);
      assertTrue(settings.edit().putBoolean(AutoLink.ENABLED, false).commit());
      saveFixture(session);
      assertTrue(AutoLink.selection().isEmpty());
      Token.save(prefs, "test-only");
      assertTrue(settings.edit().putBoolean(AutoLink.ENABLED, true).commit());
      Page live = open();
      live.waitFor("Gate");
      Page note = subscribe(AutoScreen.NOTE);
      List<MediaItem> rows = note.next();
      assertEquals("Gate", rows.get(0).getDescription().getTitle().toString());
      assertEquals("Note 1", rows.get(1).getDescription().getSubtitle().toString());
      assertPlayerOwnsAudio(session);
      Token.save(prefs, "");
      live.waitFor("Connect Genius in Liner when parked");
      assertEquals(1, subscribe(AutoScreen.LIVE).next().size());
      List<MediaItem> cleared = subscribe(AutoScreen.NOTE).next();
      assertEquals("No note for this line", cleared.get(1).getDescription().getTitle().toString());
      assertEquals("", cleared.get(1).getDescription().getSubtitle().toString());
      assertTrue(guard.attempts.isEmpty());
    } finally {
      disconnect();
      session.release();
      if (prefs.contains("secret")) Token.save(prefs, "");
      ProxySelector.setDefault(originalProxy);
      assertTrue(settings.edit().putBoolean(AutoLink.ENABLED, enabled).commit());
      player.access(original);
    }
  }

  @Test(timeout = 30000)
  public void onlyALiveSubscriptionCanStartALookup() throws Exception {
    SharedPreferences prefs = context.getSharedPreferences("genius", Context.MODE_PRIVATE);
    assertTrue(prefs.getAll().isEmpty());
    SharedPreferences settings = AutoLink.settings(context);
    boolean original = NowPlaying.enabled(context);
    boolean enabled = settings.getBoolean(AutoLink.ENABLED, false);
    MediaSession session = new MediaSession(context, "Liner subscription fixture");
    NoNetwork guard = new NoNetwork();
    ProxySelector originalProxy = ProxySelector.getDefault();
    try {
      ProxySelector.setDefault(guard);
      player.access(true);
      Token.save(prefs, "test-only");
      assertTrue(settings.edit().putBoolean(AutoLink.ENABLED, true).commit());
      Bundle hints = new Bundle();
      hints.putBoolean(MediaBrowserService.BrowserRoot.EXTRA_RECENT, false);
      connect(hints);
      assertEquals(AutoScreen.LIVE, subscribe(browser.getRoot()).next().get(0).getMediaId());
      Page live = subscribe(AutoScreen.LIVE);
      live.waitFor("Waiting for music");
      test.runOnMainSync(() -> browser.unsubscribe(AutoScreen.LIVE));
      NowPlayingTest.publish(session, "Southbound", STATE_PLAYING, 1000);
      // Allow three native samples and the skip debounce while still bound.
      SystemClock.sleep(2000);
      assertTrue(guard.attempts.isEmpty());
      live = subscribe(AutoScreen.LIVE);
      live.waitFor("Lyrics unavailable · Try again later");
      assertFalse(guard.attempts.isEmpty());
      assertPlayerOwnsAudio(session);
    } finally {
      disconnect();
      session.release();
      if (prefs.contains("secret")) Token.save(prefs, "");
      ProxySelector.setDefault(originalProxy);
      assertTrue(settings.edit().putBoolean(AutoLink.ENABLED, enabled).commit());
      player.access(original);
    }
  }

  @Test(timeout = 35000)
  public void leavingLyricsCancelsALookupQueuedBehindAnotherSong() throws Exception {
    SharedPreferences prefs = context.getSharedPreferences("genius", Context.MODE_PRIVATE);
    assertTrue(prefs.getAll().isEmpty());
    SharedPreferences settings = AutoLink.settings(context);
    boolean original = NowPlaying.enabled(context);
    boolean enabled = settings.getBoolean(AutoLink.ENABLED, false);
    MediaSession session = new MediaSession(context, "Liner queued search fixture");
    NoNetwork guard = new NoNetwork(true);
    ProxySelector originalProxy = ProxySelector.getDefault();
    try {
      ProxySelector.setDefault(guard);
      player.access(true);
      Token.save(prefs, "test-only");
      assertTrue(settings.edit().putBoolean(AutoLink.ENABLED, true).commit());
      NowPlayingTest.publish(session, "Harbour", STATE_PLAYING, 1000);
      Page live = open();
      assertNotNull("First lookup did not start", guard.attempts.poll(8, TimeUnit.SECONDS));
      NowPlayingTest.publish(session, "Terminal", STATE_PLAYING, 1000);
      while (!"Terminal · North Loop".contentEquals(live.waitFor("Looking for timed lyrics…")
          .getDescription().getSubtitle())) { /* drain the previous song */ }
      // Let the new song pass the skip delay while the first search still holds the worker.
      SystemClock.sleep(1600);
      test.runOnMainSync(() -> browser.unsubscribe(AutoScreen.LIVE));
      assertTrue(subscribe("after-leaving").next().isEmpty());
      guard.release.countDown();
      assertNull("Sent a queued search after leaving Lyrics", guard.attempts.poll(3, TimeUnit.SECONDS));
      subscribe(AutoScreen.LIVE).waitFor("Lyrics unavailable · Try again later");
      assertNotNull("Reopening Lyrics did not retry", guard.attempts.poll());
      assertPlayerOwnsAudio(session);
    } finally {
      guard.release.countDown();
      disconnect();
      session.release();
      if (prefs.contains("secret")) Token.save(prefs, "");
      ProxySelector.setDefault(originalProxy);
      assertTrue(settings.edit().putBoolean(AutoLink.ENABLED, enabled).commit());
      player.access(original);
    }
  }

  @Test
  public void carRowsKeepOnlyShortTextAndOpaqueIds() throws Exception {
    AutoScreen screen = new AutoScreen(new JSONObject().put("title", "Courier").put("artist", "North Loop")
        .put("line", "Station").put("credit", "Genius · Note 1 · North")
        .put("note", "One\nparagraph " + new String(new char[500]).replace('\0', 'a'))
        .put("player", "unrelated").put("id", "private"));
    List<MediaItem> live = screen.rows(AutoScreen.LIVE);
    assertEquals(2, live.size());
    MediaItem note = live.get(1);
    assertEquals("note", note.getMediaId());
    assertTrue(note.isBrowsable());
    assertFalse(note.isPlayable());
    String excerpt = note.getDescription().getTitle().toString();
    assertTrue(excerpt.startsWith("One paragraph "));
    assertTrue(excerpt.endsWith("…"));
    assertEquals(64, excerpt.length());
    assertNull(note.getDescription().getExtras());
    assertEquals("Genius · Note 1 · North", screen.rows(note.getMediaId()).get(1)
        .getDescription().getTitle().toString());
  }
}
