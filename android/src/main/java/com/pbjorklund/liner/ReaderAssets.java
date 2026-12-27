package com.pbjorklund.liner;

import android.annotation.SuppressLint;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;
import java.util.Collections;

/** Both readers use the same local origin and saved songs. Only the phone loads images. */
class ReaderAssets extends WebViewClient {
  static final String ORIGIN = "https://appassets.androidplatform.net";
  private final String entry;

  ReaderAssets(String entry) {
    this.entry = "/" + entry;
  }

  static void attach(WebView view, String entry) {
    attach(view, new ReaderAssets(entry));
  }

  // Both readers run packaged JavaScript. Their CSP permits only local scripts,
  // and the client below rejects other documents before they can use the bridge.
  @SuppressLint("SetJavaScriptEnabled")
  static void attach(WebView view, ReaderAssets client) {
    view.setWebViewClient(client);
    WebSettings settings = view.getSettings();
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    settings.setDomStorageEnabled(true);
    settings.setJavaScriptEnabled(true);
  }

  @Override
  public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
    return true;
  }

  @Override
  public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
    Uri uri = request.getUrl();
    if (!"GET".equals(request.getMethod())) return blocked();
    if (request.isForMainFrame()) {
      if (!(ORIGIN + entry).equals(uri.toString())) return blocked();
      return packaged(view, entry, "text/html");
    }
    if (entry.equals("/phone.html") && Artwork.allowed(uri)) return null;
    String path = uri.getEncodedPath();
    if (path == null || !(ORIGIN + path).equals(uri.toString())
        || !path.matches("/assets/[a-zA-Z0-9_-]+[.](css|js|png)")) return blocked();
    String type = path.endsWith(".png") ? "image/png" : path.endsWith(".js") ? "application/javascript" : "text/css";
    return packaged(view, path, type);
  }

  private static WebResourceResponse packaged(WebView view, String path, String type) {
    try {
      return new WebResourceResponse(type, "UTF-8", 200, "OK",
          Collections.singletonMap("X-Content-Type-Options", "nosniff"),
          view.getContext().getAssets().open(path.substring(1)));
    } catch (IOException missing) {
      return blocked();
    }
  }

  private static WebResourceResponse blocked() {
    return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", Collections.emptyMap(), null);
  }
}
