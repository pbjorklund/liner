package com.pbjorklund.liner;

import static org.junit.Assert.*;

import android.app.Instrumentation;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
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

  private void access(boolean grant) throws Exception {
    String component = new ComponentName(context, Listening.class).flattenToString();
    String command = "cmd notification " + (grant ? "allow_listener " : "disallow_listener ") + component;
    try (ParcelFileDescriptor.AutoCloseInputStream out = new ParcelFileDescriptor.AutoCloseInputStream(
             test.getUiAutomation().executeShellCommand(command))) {
      while (out.read() != -1) { /* wait for Android to finish */ }
    }
    for (int i = 0; i < 50 && NowPlaying.enabled(context) != grant; i++) SystemClock.sleep(100);
    assertEquals(grant, NowPlaying.enabled(context));
  }

  private static void publish(MediaSession session, String title, int state, long position) {
    session.setMetadata(new MediaMetadata.Builder()
        .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, title)
        .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, "North Loop")
        .putString(MediaMetadata.METADATA_KEY_ALBUM, "Night Service")
        .putLong(MediaMetadata.METADATA_KEY_DURATION, 120000).build());
    session.setPlaybackState(new PlaybackState.Builder().setState(state, position, 1f).build());
    session.setActive(true);
  }

  private JSONObject awaitTrack(String title, boolean playing) throws Exception {
    for (int i = 0; i < 50; i++) {
      JSONObject value = NowPlaying.current(context);
      if (value != null && title.equals(value.getString("title")) && value.getBoolean("playing") == playing)
        return value;
      SystemClock.sleep(100);
    }
    throw new AssertionError("Synthetic session did not reach Liner");
  }

  private void waitFor(MainActivity activity, String expression) throws Exception {
    for (int i = 0; i < 60; i++) {
      CompletableFuture<String> result = new CompletableFuture<>();
      test.runOnMainSync(() -> {
        FrameLayout content = activity.findViewById(android.R.id.content);
        WebView web = (WebView) ((FrameLayout) content.getChildAt(0)).getChildAt(0);
        web.evaluateJavascript(expression, result::complete);
      });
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
      assertNull(NowPlaying.current(context));
      publish(session, "Half Past Two", PlaybackState.STATE_PLAYING, 20000);
      test.runOnMainSync(() -> test.callActivityOnResume(reader));
      waitFor(activity, "document.querySelector('.now-playing')?.textContent.includes('Half Past Two') === true && !document.querySelector('.now-playing nav')");
      JSONObject song = awaitTrack("Half Past Two", true);
      assertEquals("North Loop", song.getString("artist"));
      assertEquals("Night Service", song.getString("album"));
      SystemClock.sleep(150);
      assertTrue(awaitTrack("Half Past Two", true).getLong("position") > song.getLong("position"));
      publish(session, "Half Past Two", PlaybackState.STATE_PAUSED, 42000);
      assertEquals(42000, awaitTrack("Half Past Two", false).getLong("position"));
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

  private void assertThrowsOff() throws Exception {
    try {
      NowPlaying.current(context);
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
