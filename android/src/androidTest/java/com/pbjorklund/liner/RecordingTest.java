package com.pbjorklund.liner;

import static org.junit.Assert.*;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.view.MotionEvent;
import android.webkit.WebView;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.junit.Assume;
import org.junit.Test;

/** Exercise the installed WebView and worker. Only the system picker's reply is simulated. */
public final class RecordingTest {
  private final Instrumentation test = InstrumentationRegistry.getInstrumentation();
  private final NowPlayingTest reader = new NowPlayingTest();

  // Eight bars at 120 BPM then eight at 96 BPM. No media player or output device.
  private static byte[] clicks() {
    int rate = 16000, bytes = 36 * rate * 2;
    ByteBuffer wav = ByteBuffer.allocate(44 + bytes).order(ByteOrder.LITTLE_ENDIAN);
    wav.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt(bytes + 36);
    wav.put("WAVEfmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16);
    wav.putShort((short) 1).putShort((short) 1).putInt(rate).putInt(rate * 2);
    wav.putShort((short) 2).putShort((short) 16);
    wav.put("data".getBytes(StandardCharsets.US_ASCII)).putInt(bytes);
    for (int i = 0; i < 64; i++) {
      int start = wav.position(), level = i % 4 == 0 ? 24000 : 10000;
      for (int j = 0; j < 1000; j++)
        wav.putShort((short) (level * Math.sin(j * 0.031) * Math.exp(-j / 100.0)));
      wav.position(start + (i < 32 ? 16000 : 20000));
    }
    return wav.array();
  }

  private static final class Picker extends Instrumentation.ActivityMonitor {
    final CompletableFuture<Intent> opened = new CompletableFuture<>();
    private final Uri file;

    Picker(Uri file) { this.file = file; }

    @Override public Instrumentation.ActivityResult onStartActivity(Intent intent) {
      if (!Intent.ACTION_OPEN_DOCUMENT.equals(intent.getAction())) return null;
      opened.complete(intent);
      return new Instrumentation.ActivityResult(Activity.RESULT_OK, new Intent().setData(file));
    }
  }

  private void openEditor(MainActivity activity) throws Exception {
    reader.waitFor(activity, "!!document.querySelector('input[type=file]') && !!document.querySelector('.now-playing')");
    reader.waitFor(activity, "(() => {document.querySelector('.setup header button')?.click();"
        + "window.priorBars = localStorage.getItem('liner.bars.v1:layout');"
        + "window.button = name => [...document.querySelectorAll('button')].find(el => el.textContent === name);"
        + "const dt = new DataTransfer();dt.items.add(new File(['[bpm:120]\\n[00:00]Start\\n[00:16]Turn'], 'verse.lrc'));"
        + "const input = document.querySelector('input[type=file]');input.files = dt.files;"
        + "input.dispatchEvent(new Event('change', {bubbles:true}));return true;})()");
    reader.waitFor(activity, "!!window.button('Bars') && !window.button('Bars').disabled");
    reader.waitFor(activity, "(() => {const bars = window.button('Bars');"
        + "if (bars.getAttribute('aria-pressed') !== 'true') bars.click();return true;})()");
    reader.waitFor(activity, "!!document.querySelector('.bar-word') && !!window.button('Edit bars')");
    reader.waitFor(activity, "(window.button('Edit bars').click(),true)");
    reader.waitFor(activity, "!!window.button('Find beats')");
    reader.waitFor(activity, "(window.button('Find beats').click(),true)");
    reader.waitFor(activity, "(() => {const pick = window.button('Choose audio file');if (!pick) return false;"
        + "pick.scrollIntoView({block:'center'});const box = pick.getBoundingClientRect();"
        + "const x = box.x + box.width/2, y = box.y + box.height/2;"
        + "window.tap = [x * devicePixelRatio, y * devicePixelRatio];"
        + "return document.elementFromPoint(x, y) === pick;})()");
  }

  // A file input needs a real user gesture. Target the rendered button, not
  // a fixed pixel or the element that had focus before the dialog opened.
  private void tapChooser(MainActivity activity) throws Exception {
    CompletableFuture<String> result = new CompletableFuture<>();
    int[] origin = new int[2];
    test.runOnMainSync(() -> {
      WebView view = NowPlayingTest.web(activity);
      view.getLocationOnScreen(origin);
      view.postVisualStateCallback(0, new WebView.VisualStateCallback() {
        @Override public void onComplete(long id) {
          view.evaluateJavascript("window.tap", result::complete);
        }
      });
    });
    JSONArray point = new JSONArray(result.get(2, TimeUnit.SECONDS));
    long start = SystemClock.uptimeMillis();
    for (int action : new int[]{MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP}) {
      MotionEvent event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action,
          origin[0] + (float) point.getDouble(0), origin[1] + (float) point.getDouble(1), 0);
      try {
        test.sendPointerSync(event);
      } finally {
        event.recycle();
      }
    }
  }

  private void review(MainActivity activity, Uri uri) throws Exception {
    Picker picker = new Picker(uri);
    test.addMonitor(picker);
    try {
      tapChooser(activity);
      Intent intent = picker.opened.get(6, TimeUnit.SECONDS);
      assertEquals("audio/*", intent.getType());
      assertTrue(intent.hasCategory(Intent.CATEGORY_OPENABLE));
      assertTrue(intent.getBooleanExtra(Intent.EXTRA_LOCAL_ONLY, false));
      assertFalse(intent.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, false));
      reader.waitFor(activity, "!!window.button('Use this map') && window.button('Save bars').disabled");
      reader.waitFor(activity, "(() => {const cells = [...document.querySelectorAll('.bar-changes td')]"
          + ".map(el => el.textContent);const seconds = s => Number(s.split(':')[1]);"
          + "return cells.length === 6 && cells[0] === '1' && seconds(cells[1]) < 0.008 && cells[2] === '120'"
          + " && cells[3] === '9' && Math.abs(seconds(cells[4]) - 16) < 0.008 && cells[5] === '96';})()");
      reader.waitFor(activity, "document.querySelector('.bar-editor input[type=file]').value === ''"
          + " && !JSON.stringify(localStorage).includes('synthetic-beats')");
      reader.waitFor(activity, "(window.button('Keep current map').click(),true)");
      reader.waitFor(activity, "!!window.button('Cancel') && !window.button('Save bars').disabled");
      reader.waitFor(activity, "(window.button('Cancel').click(),true)");
      reader.waitFor(activity, "!document.querySelector('dialog[open]') && !document.querySelector('[data-pulse]')");
    } finally {
      test.removeMonitor(picker);
    }
  }

  @Test(timeout = 45000)
  public void localAudioReturnsThroughTheChooserWithoutTakingOverPlayback() throws Exception {
    // Scoped storage lets the test supply its own content URI without a storage permission.
    Assume.assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
    ContentResolver resolver = test.getTargetContext().getContentResolver();
    ContentValues values = new ContentValues();
    values.put(MediaStore.Audio.Media.DISPLAY_NAME, "synthetic-beats.wav");
    values.put(MediaStore.Audio.Media.MIME_TYPE, "audio/wav");
    values.put(MediaStore.Audio.Media.IS_PENDING, 1);
    Uri uri = resolver.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, values);
    assertNotNull(uri);
    try {
      try (OutputStream out = resolver.openOutputStream(uri)) {
        assertNotNull(out);
        out.write(clicks());
      }
      MainActivity activity = (MainActivity) test.startActivitySync(new Intent(test.getTargetContext(), MainActivity.class)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
      try {
        openEditor(activity);
        review(activity, uri);
      } finally {
        try {
          reader.waitFor(activity, "(() => {const key = 'liner.bars.v1:layout';"
              + "if (window.priorBars === null) localStorage.removeItem(key);"
              + "else if (window.priorBars !== undefined) localStorage.setItem(key, window.priorBars);"
              + "return true;})()");
        } finally {
          test.runOnMainSync(activity::finish);
        }
      }
    } finally {
      resolver.delete(uri, null, null);
    }
  }
}
