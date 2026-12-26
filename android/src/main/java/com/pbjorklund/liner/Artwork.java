package com.pbjorklund.liner;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.net.Uri;
import android.os.SystemClock;
import java.io.*;
import java.net.*;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import org.json.*;

final class Artwork {
  private static final String MB = "https://musicbrainz.org/ws/2/";
  private static long last, cooldown;
  private static int reason;

  static boolean allowed(Uri uri) {
    String host = uri.getHost();
    return "https".equals(uri.getScheme()) && host != null && host.equals(uri.getEncodedAuthority())
        && (host.equals("images.genius.com") || host.equals("t2.genius.com")
            || host.equals("coverartarchive.org") || host.equals("archive.org")
            || host.endsWith(".archive.org"));
  }
  private static synchronized void throttle() throws Genius.UserError {
    long now = SystemClock.elapsedRealtime();
    if (now < cooldown) throw failure(reason, (cooldown - now + 999) / 1000);
    SystemClock.sleep(Math.max(0, last + 1100 - now));
    last = SystemClock.elapsedRealtime();
  }
  static URL endpoint(JSONObject request) throws Exception {
    String action = request.getString("action"), value = request.getString("value");
    if (action.equals("groups") && value.length() <= 1024)
      return new URL(MB + "release-group/?query=" + Uri.encode(value) + "&fmt=json&limit=10");
    if (value.matches("(?i)[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")) {
      if (action.equals("images"))
        return new URL("https://coverartarchive.org/release/" + value + "/");
      if (action.equals("editions"))
        return new URL(MB + "release/?fmt=json&limit=100&inc=media&release-group=" + value);
      if (action.equals("links"))
        return new URL(MB + "release/?fmt=json&limit=100&inc=artist-credits+url-rels&release-group=" + value);
    }
    throw new Genius.UserError("Invalid artwork request");
  }
  static long seconds(String delay) {
    if (delay == null) return -1;
    if (delay.matches("[0-9]{1,9}")) return Long.parseLong(delay);
    try {
      long until = ZonedDateTime.parse(delay, DateTimeFormatter.RFC_1123_DATE_TIME)
          .toInstant().toEpochMilli();
      return Math.max(1, (until - System.currentTimeMillis() + 999) / 1000);
    } catch (DateTimeParseException ignored) {
      return -1;
    }
  }
  static Genius.UserError failure(int status, long seconds) {
    return new Genius.UserError("Artwork lookup returned HTTP " + status + "."
        + (seconds > 0 ? " Retry after: " + seconds : ""));
  }
  private static synchronized void slowDown(int code, long seconds) {
    long until = SystemClock.elapsedRealtime() + (seconds < 0 ? 2 : Math.max(1, seconds)) * 1000;
    if (until > cooldown) {
      cooldown = until;
      reason = code;
    }
  }
  private static JSONObject read(InputStream stream) throws IOException, JSONException, Genius.UserError {
    try (Reader in = new InputStreamReader(stream, UTF_8)) {
      char[] buf = new char[8192];
      StringBuilder data = new StringBuilder();
      int n;
      while ((n = in.read(buf)) != -1) {
        if (data.length() + n > 4000000) throw new Genius.UserError("Artwork listing too large");
        data.append(buf, 0, n);
      }
      return new JSONObject(data.toString());
    }
  }
  private static URL redirect(URL url, String location) throws Exception {
    if (location == null) throw new Genius.UserError("Missing artwork address");
    URL target = new URL(url, location);
    if (!allowed(Uri.parse(target.toString()))) throw new Genius.UserError("Unexpected artwork address");
    return target;
  }
  private static JSONObject fetch(URL url) throws Exception {
    boolean retried = false;
    for (int i = 0; i < 6; i++) {
      boolean catalog = url.getHost().equals("musicbrainz.org");
      if (catalog) throttle();
      HttpURLConnection c = (HttpURLConnection) url.openConnection();
      c.setInstanceFollowRedirects(false);
      c.setUseCaches(false);
      c.setConnectTimeout(10000);
      c.setReadTimeout(12000);
      c.setRequestProperty("Accept", "application/json");
      c.setRequestProperty("User-Agent", "Liner/" + BuildConfig.VERSION_NAME + " (https://github.com/pbjorklund/liner)");
      long delay;
      try {
        int status = c.getResponseCode();
        if (status == 404) return null;
        if (status == 200) return read(c.getInputStream());
        if (status >= 300 && status < 400) {
          url = redirect(url, c.getHeaderField("Location"));
          continue;
        }
        delay = seconds(c.getHeaderField("Retry-After"));
        if (catalog && (status == 429 || status == 503)) slowDown(status, delay);
        if (status != 503 || retried || delay > 10) throw failure(status, delay);
      } finally {
        c.disconnect();
      }
      retried = true;
      Thread.sleep(Math.max(2, delay) * 1000);
    }
    throw new Genius.UserError("Too many artwork redirects");
  }
  static JSONObject request(String json) throws Exception {
    try {
      return fetch(endpoint(new JSONObject(json)));
    } catch (SocketTimeoutException e) {
      throw new Genius.UserError("Artwork lookup timed out");
    } catch (javax.net.ssl.SSLException e) {
      throw new Genius.UserError("No secure connection to artwork service");
    } catch (IOException e) {
      throw new Genius.UserError("Cannot reach artwork service");
    } catch (JSONException e) {
      throw new Genius.UserError("Unreadable artwork listing");
    }
  }
}
