package com.pbjorklund.liner;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.net.Uri;
import android.os.SystemClock;
import java.io.*;
import java.net.*;
import org.json.*;

final class Artwork {
  private static final String MB = "https://musicbrainz.org/ws/2/";
  private static long last;
  static boolean allowed(Uri uri) {
    String host = uri.getHost();
    return "https".equals(uri.getScheme()) && host != null && uri.getPort() == -1
        && (host.equals("images.genius.com") || host.equals("t2.genius.com")
            || host.equals("coverartarchive.org") || host.equals("archive.org")
            || host.endsWith(".archive.org"));
  }
  private static synchronized void throttle() {
    SystemClock.sleep(Math.max(0, last + 1100 - SystemClock.elapsedRealtime()));
    last = SystemClock.elapsedRealtime();
  }
  private static URL endpoint(JSONObject request) throws Exception {
    String action = request.getString("action"), value = request.getString("value");
    if (action.equals("groups") && value.length() <= 1024) {
      throttle();
      return new URL(MB + "release-group/?query=" + Uri.encode(value) + "&fmt=json&limit=10");
    }
    if (value.matches("[a-fA-F0-9-]{36}")) {
      if (action.equals("images"))
        return new URL("https://coverartarchive.org/release/" + value + "/");
      if (action.equals("editions")) {
        throttle();
        return new URL(MB + "release/?fmt=json&limit=100&inc=media&release-group=" + value);
      }
    }
    throw new IOException("Invalid artwork request");
  }
  static JSONObject request(String json) throws Exception {
    URL url = endpoint(new JSONObject(json));
    for (int i = 0; i < 6; i++) {
      HttpURLConnection c = (HttpURLConnection) url.openConnection();
      c.setInstanceFollowRedirects(false);
      c.setConnectTimeout(10000);
      c.setReadTimeout(12000);
      c.setRequestProperty("Accept", "application/json");
      c.setRequestProperty("User-Agent", "Liner/0.1.0 (https://github.com/pbjorklund/liner)");
      try {
        int status = c.getResponseCode();
        if (status == 404)
          return new JSONObject();
        if (status >= 300 && status < 400) {
          url = new URL(url, c.getHeaderField("Location"));
          if (!allowed(Uri.parse(url.toString())))
            throw new IOException();
          continue;
        }
        if (status != 200)
          throw new IOException();
        try (Reader in = new InputStreamReader(c.getInputStream(), UTF_8)) {
          char[] buf = new char[8192];
          StringBuilder data = new StringBuilder();
          int n;
          while ((n = in.read(buf)) != -1) {
            if (data.length() + n > 4000000)
              throw new IOException();
            data.append(buf, 0, n);
          }
          return new JSONObject(data.toString());
        }
      } finally {
        c.disconnect();
      }
    }
    throw new IOException();
  }
}
