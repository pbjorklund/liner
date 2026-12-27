package com.pbjorklund.liner;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import java.util.ArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/** Runs Liner's packaged timing and cache code even when no phone Activity exists.
 * The WebView never draws on the head unit. Android Auto only sees AutoScreen rows. */
final class AutoReader extends ReaderAssets {
  private final Handler main = new Handler(Looper.getMainLooper());
  private final Runnable timeout = this::failed;
  private final ExecutorService sessions = Executors.newSingleThreadExecutor();
  private final ExecutorService notes = Executors.newSingleThreadExecutor();
  private final ExecutorService lyrics = Executors.newSingleThreadExecutor();
  private final Context context;
  private final Consumer<AutoScreen> display;
  private final Runnable checkBrowser;
  private final ArrayList<CountDownLatch> pending = new ArrayList<>();
  private final SharedPreferences account;
  private final SharedPreferences.OnSharedPreferenceChangeListener accountChanged =
      (prefs, key) -> invalidate();
  private volatile boolean closed, connected;
  private volatile Object cycle = new Object();
  private volatile Object epoch = AutoLink.epoch();
  private String selection;
  private WebView web;
  private String last;
  private boolean changed, started, checked;

  AutoReader(Context context, Consumer<AutoScreen> display, Runnable checkBrowser) {
    super("auto.html");
    this.context = context;
    this.display = display;
    this.checkBrowser = checkBrowser;
    account = context.getSharedPreferences("genius", Context.MODE_PRIVATE);
  }

  void start() {
    try {
      web = new WebView(context);
      ReaderAssets.attach(web, this);
      web.addJavascriptInterface(new Bridge(), "LinerAndroid");
      account.registerOnSharedPreferenceChangeListener(accountChanged);
      main.postDelayed(timeout, 9000);
      web.loadUrl(ORIGIN + "/auto.html");
    } catch (RuntimeException unavailable) {
      failed();
    }
  }

  private void invalidate() {
    changed = true;
    checked = false;
    connected = false;
    cycle = new Object();
    last = null;
    if (!closed) display.accept(new AutoScreen("Checking Genius connection…", ""));
  }

  @Override
  public void onPageFinished(WebView view, String url) {
    if (closed || started || !(ORIGIN + "/auto.html").equals(url)) return;
    started = true;
    poll();
  }

  @Override
  public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
    failed();
    return true;
  }

  // A detached WebView can throttle JavaScript timers. Drive the clock from
  // Android, with at most one sample in flight, independent of provider I/O.
  private void poll() {
    if (closed) return;
    Object expected = cycle;
    boolean check = !checked;
    sessions.execute(() -> {
      if (check) checkAccount(expected);
      try {
        JSONObject track = NowPlaying.current(context, false);
        main.post(() -> update(track, true));
      } catch (NowPlaying.Off denied) {
        main.post(() -> update(null, false));
      } catch (RuntimeException | JSONException unavailable) {
        main.post(() -> update(null, true));
      }
    });
  }

  private void checkAccount(Object expected) {
    boolean available = hasAccount();
    main.post(() -> {
      if (closed || expected != cycle) return;
      checked = true;
      connected = available;
    });
  }

  private boolean hasAccount() {
    try {
      return Boolean.TRUE.equals(Genius.call(context, "connected", ""));
    } catch (Exception unreadable) {
      return false;
    }
  }

  // Ask Android only when a worker is about to send a request. A previous
  // subscription may have ended while waiting for the worker or rate limit.
  private boolean canSend(Object expected) {
    if (!current(expected)) return false;
    CountDownLatch ready = new CountDownLatch(1);
    main.post(() -> {
      if (closed || expected != cycle) {
        ready.countDown();
        return;
      }
      pending.add(ready);
      if (pending.size() == 1) checkBrowser.run();
    });
    try {
      return ready.await(3, TimeUnit.SECONDS) && current(expected) && NowPlaying.enabled(context);
    } catch (InterruptedException stopped) {
      Thread.currentThread().interrupt();
      return false;
    }
  }

  // Only a live page subscription wakes a current request. Cancellation
  // changes the cycle before waking workers, so they fail the check above.
  void releaseWaiters() {
    for (CountDownLatch ready : pending) ready.countDown();
    pending.clear();
  }

  private void update(JSONObject track, boolean access) {
    if (closed) return;
    // On Android 9 and 10 clearing preferences doesn't notify the listener.
    if (connected && !account.contains("secret")) invalidate();
    if (!access) cycle = new Object();
    try {
      Object next = AutoLink.epoch();
      JSONObject frame = new JSONObject().put("access", access).put("track", track)
          .put("connected", checked && connected).put("accountChanged", changed)
          .put("cleared", next != epoch);
      changed = false;
      epoch = next;
      String shared = access && track != null ? AutoLink.selection() : "";
      if (!shared.equals(selection)) {
        selection = shared;
        frame.put("selection", shared);
      }
      web.evaluateJavascript("window.linerAuto(" + frame + ")", this::render);
    } catch (JSONException invalid) {
      failed();
    }
  }

  private void render(String value) {
    if (closed) return;
    main.removeCallbacks(timeout);
    if (!changed && epoch == AutoLink.epoch() && !java.util.Objects.equals(last, value)) {
      try {
        if (value == null || value.length() > 8192) throw new JSONException("Invalid frame");
        AutoScreen next = new AutoScreen(new JSONObject(value));
        last = value;
        display.accept(next);
      } catch (JSONException invalid) {
        failed();
        return;
      }
    }
    main.postDelayed(this::poll, 400);
    main.postDelayed(timeout, 9000);
  }

  private void failed() {
    if (closed) return;
    close();
    display.accept(new AutoScreen("Reader unavailable",
        "When parked, switch Android Auto off and on in Liner."));
  }

  void close() {
    if (closed) return;
    closed = true;
    account.unregisterOnSharedPreferenceChangeListener(accountChanged);
    main.removeCallbacksAndMessages(null);
    releaseWaiters();
    sessions.shutdownNow();
    lyrics.shutdownNow();
    notes.shutdownNow();
    selection = null;
    last = null;
    if (web != null) {
      web.removeJavascriptInterface("LinerAndroid");
      web.destroy();
      web = null;
    }
  }

  private boolean current(Object expected) {
    return !closed && connected && expected == cycle && epoch == AutoLink.epoch()
        && AutoLink.settings(context).getBoolean(AutoLink.ENABLED, false)
        && account.contains("secret");
  }

  private Object lookup(String action, String value, Object expected) throws Exception {
    if (!current(expected)) throw new InterruptedException();
    BooleanSupplier allowed = () -> canSend(expected);
    switch (action) {
      case "lyrics": return Lyrics.request(value, allowed);
      case "search":
      case "notes": return Genius.call(context, action, value, allowed);
      default: throw new IllegalArgumentException();
    }
  }

  private final class Bridge {
    @JavascriptInterface
    public void cancel() {
      cycle = new Object();
      main.post(AutoReader.this::releaseWaiters);
    }

    @JavascriptInterface
    public void request(int id, String action, String value) {
      if (closed) return;
      Object expected = cycle;
      main.post(() -> {
        if (closed || expected != cycle) return;
        ExecutorService pool = "lyrics".equals(action) ? lyrics : notes;
        pool.execute(() -> deliver(id, action, value, expected));
      });
    }

    private void deliver(int id, String action, String value, Object expected) {
      String result;
      try {
        result = String.valueOf(lookup(action, value, expected));
      } catch (Genius.UserError error) {
        result = JSONObject.quote(error.getMessage());
      } catch (Exception error) {
        result = JSONObject.quote("Service unavailable");
      }
      String reply = "window.linerReply(" + id + "," + result + ")";
      main.post(() -> {
        if (closed) return;
        web.evaluateJavascript(current(expected) ? reply : "window.linerReply(" + id + ",'Cancelled')", null);
      });
    }
  }
}
