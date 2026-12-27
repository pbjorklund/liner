package com.pbjorklund.liner;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;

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

  static void attach(WebView view, ReaderAssets client) {
    WebSettings settings = view.getSettings();
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    view.setWebViewClient(client);
  }

  @Override
  public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
    return true;
  }

  @Override
  public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
    Uri uri = request.getUrl();
    if (entry.equals("/phone.html") && Artwork.allowed(uri)) return null;
    String path = uri.getPath();
    if ("https".equals(uri.getScheme()) && "appassets.androidplatform.net".equals(uri.getEncodedAuthority())
        && path != null && (path.equals(entry) || path.matches("/assets/[a-zA-Z0-9_-]+[.](css|js|png)"))) {
      String type = path.endsWith(".png") ? "image/png" : path.endsWith(".js") ? "application/javascript"
          : path.endsWith(".css") ? "text/css" : "text/html";
      try {
        return new WebResourceResponse(type, "UTF-8", view.getContext().getAssets().open(path.substring(1)));
      } catch (IOException ignored) {
        // Never fall through to the network for missing packaged files.
      }
    }
    return new WebResourceResponse("text/plain", "UTF-8", null);
  }
}
