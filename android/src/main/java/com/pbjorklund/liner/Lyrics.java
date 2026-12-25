package com.pbjorklund.liner;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.net.Uri;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.*;

/** LRCLIB is public. No Genius credentials, local files or player identifiers belong here. */
final class Lyrics {
  static Uri endpoint(JSONObject track, long recordingId) throws JSONException {
    Uri.Builder url = Uri.parse("https://lrclib.net/api/get").buildUpon();
    if (recordingId > 0) return url.appendPath(Long.toString(recordingId)).build();
    url.appendQueryParameter("track_name", track.getString("title").trim());
    url.appendQueryParameter("artist_name", track.getString("artist").trim());
    String album = track.optString("album", "").trim();
    if (!album.isEmpty()) url.appendQueryParameter("album_name", album);
    long seconds = Math.round(track.optDouble("duration", 0) / 1000);
    if (seconds > 0 && seconds <= 3600)
      url.appendQueryParameter("duration", Long.toString(seconds));
    return url.build();
  }

  private static void validator(HttpURLConnection connection, JSONObject previous,
      String field, String header) {
    if (previous == null || previous.isNull(field)) return;
    String value = previous.optString(field, "");
    if (value.matches("[ -~]{1,512}")) connection.setRequestProperty(header, value);
  }

  private static JSONObject read(InputStream input) throws IOException, JSONException {
    try (InputStream stream = input) {
      ByteArrayOutputStream bytes = new ByteArrayOutputStream();
      byte[] chunk = new byte[8192];
      int n;
      while ((n = stream.read(chunk)) != -1) {
        if (bytes.size() + n > 4000000) throw new IOException();
        bytes.write(chunk, 0, n);
      }
      return new JSONObject(bytes.toString(UTF_8.name()));
    }
  }

  static Object result(JSONObject row, long expectedId) throws JSONException {
    long id = row.getLong("id");
    if (id <= 0 || (expectedId > 0 && expectedId != id) || row.optBoolean("instrumental")
        || !(row.opt("syncedLyrics") instanceof String)) return JSONObject.NULL;
    return new JSONObject().put("id", id).put("syncedLyrics", row.getString("syncedLyrics"));
  }

  private static Object fetch(HttpURLConnection connection, long id) throws Exception {
    int code = connection.getResponseCode();
    if (code == 304) return new JSONObject().put("unchanged", true);
    if (code == 404) return JSONObject.NULL;
    if (code != 200) throw new Genius.UserError("LRCLIB returned HTTP " + code + ". Try again later.");
    Object item = result(read(connection.getInputStream()), id);
    if (item instanceof JSONObject)
      ((JSONObject) item).put("etag", connection.getHeaderField("ETag"))
          .put("modified", connection.getHeaderField("Last-Modified"));
    return item;
  }

  static Object request(String value) throws Exception {
    JSONObject payload = new JSONObject(value);
    JSONObject previous = payload.optJSONObject("revision");
    long id = previous == null ? 0 : previous.optLong("id");
    Uri uri = endpoint(payload.getJSONObject("track"), id);
    HttpURLConnection conn = (HttpURLConnection) new URL(uri.toString()).openConnection();
    try {
      conn.setInstanceFollowRedirects(false);
      conn.setUseCaches(false);
      conn.setConnectTimeout(10000);
      conn.setReadTimeout(10000);
      conn.setRequestProperty("User-Agent", "Liner/0.2.0 (https://github.com/pbjorklund/liner)");
      if (id > 0) {
        validator(conn, previous, "etag", "If-None-Match");
        validator(conn, previous, "modified", "If-Modified-Since");
      }
      return fetch(conn, id);
    } catch (IOException | JSONException e) {
      throw new Genius.UserError("Could not load timed lyrics from LRCLIB.");
    } finally {
      conn.disconnect();
    }
  }
}
