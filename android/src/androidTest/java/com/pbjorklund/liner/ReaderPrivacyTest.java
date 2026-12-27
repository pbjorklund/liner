package com.pbjorklund.liner;

import static org.junit.Assert.*;

import android.app.Instrumentation;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.res.XmlResourceParser;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.drawable.AdaptiveIconDrawable;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.InputStream;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Map;
import java.util.Scanner;
import java.util.Set;
import org.junit.Test;
import org.xmlpull.v1.XmlPullParser;

public final class ReaderPrivacyTest {
  private final Instrumentation test = InstrumentationRegistry.getInstrumentation();
  private final Context context = test.getTargetContext();

  @Test
  public void appDataStaysOutOfBackupsAndDeviceTransfers() throws Exception {
    assertEquals(0, context.getApplicationInfo().flags & ApplicationInfo.FLAG_ALLOW_BACKUP);
    try (XmlResourceParser rules = context.getResources().getXml(R.xml.data_extraction_rules)) {
      assertEquals(XmlPullParser.START_DOCUMENT, rules.next());
      assertEquals(XmlPullParser.START_TAG, rules.nextTag());
      assertEquals("data-extraction-rules", rules.getName());
      Set<String> sections = new HashSet<>(Arrays.asList("cloud-backup", "device-transfer"));
      while (rules.nextTag() == XmlPullParser.START_TAG) {
        assertTrue(sections.remove(rules.getName()));
        Set<String> domains = new HashSet<>(Arrays.asList("root", "file", "database", "sharedpref", "external",
            "device_root", "device_file", "device_database", "device_sharedpref"));
        while (rules.nextTag() == XmlPullParser.START_TAG) {
          assertEquals("exclude", rules.getName());
          assertEquals(".", rules.getAttributeValue(null, "path"));
          assertTrue(domains.remove(rules.getAttributeValue(null, "domain")));
          assertEquals(XmlPullParser.END_TAG, rules.nextTag());
        }
        assertTrue(domains.toString(), domains.isEmpty());
      }
      assertTrue(sections.toString(), sections.isEmpty());
    }
  }

  @Test
  public void themedLauncherDiscHasTransparentGroovesAndSpindle() {
    if (Build.VERSION.SDK_INT < 33) return;
    AdaptiveIconDrawable icon = (AdaptiveIconDrawable) context.getDrawable(context.getApplicationInfo().icon);
    Drawable disc = icon.getMonochrome();
    assertNotNull(disc);
    Bitmap pixels = Bitmap.createBitmap(216, 216, Bitmap.Config.ARGB_8888);
    disc.setBounds(0, 0, 216, 216);
    disc.draw(new Canvas(pixels));
    assertEquals(0, Color.alpha(pixels.getPixel(108, 108)));
    assertEquals(255, Color.alpha(pixels.getPixel(108, 96)));
    assertEquals(0, Color.alpha(pixels.getPixel(75, 75)));
    assertEquals(255, Color.alpha(pixels.getPixel(69, 69)));
    assertEquals(0, Color.alpha(pixels.getPixel(57, 57)));
  }

  private static WebResourceRequest request(String url, boolean document, String method) {
    return new WebResourceRequest() {
      @Override public Uri getUrl() { return Uri.parse(url); }
      @Override public boolean isForMainFrame() { return document; }
      @Override public boolean isRedirect() { return false; }
      @Override public boolean hasGesture() { return false; }
      @Override public String getMethod() { return method; }
      @Override public Map<String, String> getRequestHeaders() { return Collections.emptyMap(); }
    };
  }

  private static void blocked(WebResourceResponse response) {
    assertNotNull("A null response lets WebView fetch the URL", response);
    assertEquals(403, response.getStatusCode());
    assertNull(response.getData());
  }

  @Test
  public void onlyPackagedReadersCanUseTheBridge() throws Exception {
    for (String page : new String[]{"phone.html", "auto.html"}) {
      ReaderAssets client = new ReaderAssets(page);
      WebView[] views = new WebView[1];
      test.runOnMainSync(() -> {
        views[0] = new WebView(context);
        ReaderAssets.attach(views[0], client);
      });
      WebView view = views[0];
      try {
        test.runOnMainSync(() -> {
          WebSettings settings = view.getSettings();
          assertSame(client, view.getWebViewClient());
          assertTrue(settings.getJavaScriptEnabled());
          assertFalse(settings.getAllowFileAccess());
          assertFalse(settings.getAllowContentAccess());
          assertEquals(WebSettings.MIXED_CONTENT_NEVER_ALLOW, settings.getMixedContentMode());
        });
        checkRequests(view, client, page);
      } finally {
        test.runOnMainSync(view::destroy);
      }
    }
  }

  private static void checkRequests(WebView view, ReaderAssets client, String page) throws Exception {
    String origin = ReaderAssets.ORIGIN;
    String entry = origin + "/" + page;
    WebResourceResponse html = client.shouldInterceptRequest(view, request(entry, true, "GET"));
    assertEquals(200, html.getStatusCode());
    assertEquals("text/html", html.getMimeType());
    assertEquals("nosniff", html.getResponseHeaders().get("X-Content-Type-Options"));
    try (InputStream input = html.getData(); Scanner scanner = new Scanner(input, "UTF-8")) {
      String text = scanner.useDelimiter("\\A").next();
      assertTrue(text.contains("Content-Security-Policy"));
      assertTrue(text.contains("default-src 'none';"));
      assertTrue(text.contains("script-src 'self';"));
    }
    blocked(client.shouldInterceptRequest(view, request(entry, true, "POST")));
    blocked(client.shouldInterceptRequest(view, request(entry, false, "GET")));
    String image = "https://images.genius.com/cover.jpg";
    for (String url : new String[]{image, "file:///android_asset/phone.html", "content://sample/phone.html",
        origin + ".example.test/phone.html", origin + "/assets/code.js", entry + "?a=1",
        origin + (page.equals("phone.html") ? "/auto.html" : "/phone.html")}) {
      WebResourceRequest load = request(url, true, "GET");
      assertTrue(client.shouldOverrideUrlLoading(view, load));
      blocked(client.shouldInterceptRequest(view, load));
    }
    for (String url : new String[]{origin + "/assets/missing.js", origin + "/assets/%2e%2e/phone.html",
        "https://images.genius.com.example.test/cover.jpg", "https://example.test/assets/code.js"}) {
      blocked(client.shouldInterceptRequest(view, request(url, false, "GET")));
    }
    WebResourceResponse artwork = client.shouldInterceptRequest(view, request(image, false, "GET"));
    if (page.equals("phone.html")) assertNull(artwork);
    else blocked(artwork);
  }
}
