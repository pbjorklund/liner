package com.pbjorklund.liner;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.widget.FrameLayout;
import java.io.IOException;
import java.util.concurrent.*;
import org.json.*;

public final class MainActivity extends Activity {
  private static final String ORIGIN = "https://appassets.androidplatform.net";
  private final ExecutorService worker = Executors.newSingleThreadExecutor();
  private final ExecutorService lyrics = Executors.newSingleThreadExecutor();
  private final ExecutorService artwork = Executors.newSingleThreadExecutor();
  private final ExecutorService background = Executors.newSingleThreadExecutor();
  // A slow network request must not delay a skip or a permission change.
  private final ExecutorService sessions = Executors.newSingleThreadExecutor();
  private final GeniusLogin login = new GeniusLogin();
  private final ExecutorService auth = Executors.newSingleThreadExecutor();
  private WebView web;
  private ValueCallback<Uri[]> pending;

  @Override
  public void onCreate(Bundle state) {
    super.onCreate(state);
    web = new WebView(this);
    web.setBackgroundColor(0xff1f1f28);
    FrameLayout root = new FrameLayout(this);
    root.setBackgroundColor(0xff1f1f28);
    root.addView(web);
    root.setOnApplyWindowInsetsListener((view, insets) -> {
      view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
          insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
      return insets;
    });
    WebSettings settings = web.getSettings();
    settings.setTextZoom(Math.round(100 * getResources().getConfiguration().fontScale));
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    web.setWebViewClient(new WebViewClient() {
      @Override
      public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) {
        return true;
      }
      @Override
      public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest r) {
        Uri uri = r.getUrl();
        String path = uri.getPath();
        if (Artwork.allowed(uri))
          return null;
        if ("https".equals(uri.getScheme())
            && "appassets.androidplatform.net".equals(uri.getAuthority()) && path != null
            && (path.equals("/phone.html")
                || path.matches("/assets/[a-zA-Z0-9_-]+[.](css|js|png)"))) {
          String type = path.endsWith(".png") ? "image/png"
              : path.endsWith(".js")          ? "application/javascript"
              : path.endsWith(".css")         ? "text/css"
                                              : "text/html";
          try {
            return new WebResourceResponse(type, "UTF-8", getAssets().open(path.substring(1)));
          } catch (IOException ignored) {
          }
        }
        return new WebResourceResponse("text/plain", "UTF-8", null);
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override
      public boolean onShowFileChooser(
          WebView w, ValueCallback<Uri[]> cb, FileChooserParams params) {
        if (pending != null)
          pending.onReceiveValue(null);
        pending = cb;
        Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                          .addCategory(Intent.CATEGORY_OPENABLE)
                          .setType("*/*");
        if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE)
          pick.setType("image/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
          startActivityForResult(pick, 10);
        } catch (android.content.ActivityNotFoundException e) {
          pending = null;
          cb.onReceiveValue(null);
        }
        return true;
      }
    });
    web.addJavascriptInterface(new Bridge(), "LinerAndroid");
    setContentView(root);
    web.loadUrl(ORIGIN + "/phone.html");
  }
  @Override
  protected void onPause() {
    web.evaluateJavascript("window.dispatchEvent(new Event('liner-pause'))", null);
    super.onPause();
  }
  @Override
  protected void onResume() {
    super.onResume();
    web.evaluateJavascript("window.dispatchEvent(new Event('liner-resume'))", null);
  }
  @Override
  public void onConfigurationChanged(Configuration configuration) {
    super.onConfigurationChanged(configuration);
    web.getSettings().setTextZoom(Math.round(100 * configuration.fontScale));
  }
  @Override
  protected void onActivityResult(int code, int result, Intent data) {
    super.onActivityResult(code, result, data);
    if (code != 10 || pending == null)
      return;
    java.util.List<Uri> uris = new java.util.ArrayList<>();
    if (result == RESULT_OK && data != null) {
      if (data.getClipData() != null) {
        for (int i = 0; i < data.getClipData().getItemCount(); i++)
          uris.add(data.getClipData().getItemAt(i).getUri());
      } else
        uris.add(data.getData());
    }
    uris.removeIf(uri -> uri == null || !"content".equals(uri.getScheme()));
    pending.onReceiveValue(uris.isEmpty() ? null : uris.toArray(new Uri[0]));
    pending = null;
  }
  @Override
  protected void onDestroy() {
    login.cancel();
    auth.shutdownNow();
    sessions.shutdownNow();
    lyrics.shutdownNow();
    artwork.shutdownNow();
    background.shutdownNow();
    worker.shutdownNow();
    web.removeJavascriptInterface("LinerAndroid");
    web.destroy();
    super.onDestroy();
  }
  private String message(Exception e) {
    if (e instanceof NowPlaying.Off)
      return "Liner needs notification access to see what is playing.";
    if (e instanceof Genius.UserError)
      return e.getMessage();
    if (e instanceof javax.net.ssl.SSLException)
      return "Could not establish a secure connection to Genius.";
    if (e instanceof java.net.SocketTimeoutException)
      return "Genius did not respond in time. Try again.";
    if (e instanceof IOException)
      return "Could not reach Genius. Check your connection.";
    if (e instanceof JSONException)
      return "Unexpected response from Genius.";
    if (e instanceof java.security.GeneralSecurityException)
      return "Cannot read your token. Reconnect in Settings.";
    return "Could not complete the request. Try again.";
  }
  private ExecutorService executor(String action) {
    if (action.equals("now_playing") || action.equals("now_playing_enabled")) return sessions;
    if (action.equals("lyrics")) return lyrics;
    if (action.equals("artwork")) return artwork;
    if (action.equals("tracks") || action.equals("prefetch_song") || action.equals("prefetch_notes"))
      return background;
    if (action.equals("sign_in") || action.equals("save") || action.equals("cancel_sign_in")) return auth;
    return worker;
  }
  private Object handle(String action, String value) throws Exception {
    switch (action) {
      case "sign_in_ready": return GeniusLogin.ready();
      case "cancel_sign_in": return true;
      case "lyrics": return Lyrics.request(value);
      case "artwork": return Artwork.request(value);
      case "prefetch_notes": return Genius.call(this, "notes", value);
      case "prefetch_song": return Genius.call(this, "song", value);
      case "open_album": return AlbumLink.open(this, value);
      case "now_playing": return NowPlaying.current(this, value.equals("with_art"));
      case "now_playing_enabled": return NowPlaying.enabled(MainActivity.this);
      default: return Genius.call(this, action, value);
    }
  }
  private final class Bridge {
    @JavascriptInterface
    public void request(int id, String action, String value) {
      if (action.equals("cancel_sign_in") || action.equals("save")) login.cancel();
      // A cancellation may arrive while sign-in is still in the executor queue.
      long queued = login.generation();
      executor(action).execute(() -> {
        String result;
        try {
          Object response = action.equals("sign_in")
              ? login.signIn(MainActivity.this, queued) : handle(action, value);
          result = response == null ? "null" : response.toString();
        } catch (Exception e) {
          result = JSONObject.quote(message(e));
        }
        String reply = "window.linerReply(" + id + "," + result + ")";
        runOnUiThread(() -> {
          if (!isDestroyed())
            web.evaluateJavascript(reply, null);
        });
      });
    }
    @JavascriptInterface
    public void listenerSettings() {
      runOnUiThread(() -> {
        try {
          startActivity(NowPlaying.settings());
        } catch (android.content.ActivityNotFoundException ignored) {
          web.evaluateJavascript("window.dispatchEvent(new Event('liner-settings-unavailable'))", null);
        }
      });
    }
    @JavascriptInterface
    public void open(String url) {
      Uri uri = Uri.parse(url);
      if ("https".equals(uri.getScheme()) && "genius.com".equals(uri.getAuthority()))
        runOnUiThread(() -> {
          try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
          } catch (android.content.ActivityNotFoundException ignored) {
          }
        });
    }
  }
}
