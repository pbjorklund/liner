package com.pbjorklund.liner;

import static org.junit.Assert.*;

import android.app.Instrumentation;
import android.app.UiAutomation;
import android.content.Context;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.FileInputStream;
import org.junit.Test;

public final class NowPlayingTest {
  @Test(timeout = 20000)
  public void sessionsAreReadOnlyAfterAccessIsGranted() throws Exception {
    Instrumentation test = InstrumentationRegistry.getInstrumentation();
    Context context = test.getTargetContext();
    UiAutomation shell = test.getUiAutomation();
    String listener = context.getPackageName() + "/" + Listening.class.getName();
    try {
      shell.executeShellCommand("cmd notification disallow_listener " + listener).close();
      Thread.sleep(600);
      assertFalse(NowPlaying.enabled(context));
      try {
        NowPlaying.current(context);
        fail("read sessions without access");
      } catch (NowPlaying.Off expected) {
      }
      shell.executeShellCommand("cmd notification allow_listener " + listener).close();
      Thread.sleep(800);
      assertTrue(NowPlaying.enabled(context));
      Object current = null;
      for (int i = 0; i < 10; i++) {
        try { current = NowPlaying.current(context); break; }
        catch (NowPlaying.Off stillOff) { Thread.sleep(500); }
      }
      assertNull("nothing plays on a test device, got " + current, current);
    } finally {
      shell.executeShellCommand("cmd notification disallow_listener " + listener).close();
    }
  }

  @Test(timeout = 10000)
  public void theAccessScreenIsTheSystemOne() {
    Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    assertNotNull(context.getPackageManager().resolveActivity(NowPlaying.settings(), 0));
  }
}
