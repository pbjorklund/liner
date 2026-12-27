package com.pbjorklund.liner;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import java.io.*;
import java.net.*;
import java.util.function.BooleanSupplier;
import org.json.*;

final class Genius {
  // Do not request unopened songs without provider support for bulk offline use.
  private static final boolean ALBUM_PREFETCH = false;
  static final class UserError extends Exception {
    UserError(String message) {
      super(message);
    }
  }
  static void verify(String token) throws Exception {
    if (!token.matches("[!-~]{1,2048}")) throw new UserError("Check the token format.");
    get(token, "search?q=Liner").getJSONArray("hits");
  }
  static Object call(Context context, String action, String value) throws Exception {
    return call(context, action, value, () -> true);
  }
  static Object call(Context context, String action, String value, BooleanSupplier active) throws Exception {
    SharedPreferences prefs = context.getSharedPreferences("genius", Context.MODE_PRIVATE);
    if (action.equals("save")) {
      if (!value.isEmpty()) verify(value);
      Token.save(prefs, value);
      return !value.isEmpty();
    }
    String token = Token.read(prefs);
    if (action.equals("connected"))
      return !token.isEmpty();
    if (token.isEmpty())
      throw new UserError("Connect Genius first.");
    if (action.equals("search")) {
      if (!active.getAsBoolean()) throw new InterruptedException();
      return search(token, value);
    }
    long id = Long.parseLong(value);
    if (action.equals("notes")) return notes(prefs, token, id, active);
    if (action.equals("tracks")) return ALBUM_PREFETCH ? tracks(context, token, id) : null;
    if (!action.equals("album") && !action.equals("song"))
      throw new UserError("Unknown request.");
    JSONObject item = get(token, action + "s/" + id + "?text_format=plain").getJSONObject(action);
    return details(item);
  }
  static JSONObject details(JSONObject item) throws JSONException {
    JSONObject details = new JSONObject();
    JSONObject credit = item.optJSONObject("artist");
    if (credit != null && !credit.isNull("name")) details.put("artist", credit.getString("name"));
    if (item.has("name")) details.put("name", item.optString("name"));
    double seconds = item.optDouble("duration", 0);
    if (seconds > 0) details.put("duration", Math.round(seconds * 1000));
    JSONObject description = item.optJSONObject("description");
    if (description != null)
      details.put("description", description.optString("plain", ""));
    details.put("url", item.optString("url"));
    details.put(
        "date", item.optString("release_date_for_display", item.optString("release_date", "")));
    JSONObject album = item.optJSONObject("album");
    if (album != null) {
      details.put("albumId", album.optLong("id")).put("albumName", album.optString("name"));
      if (!album.isNull("cover_art_url"))
        details.put("cover", album.getString("cover_art_url"));
      JSONObject artist = album.optJSONObject("artist");
      if (artist != null)
        details.put("albumArtist", artist.optString("name"));
    }
    return details;
  }
  private static JSONArray tracks(Context context, String token, long id) throws Exception {
    JSONArray results = new JSONArray();
    int page = 1;
    while (page > 0) {
      if (Thread.currentThread().isInterrupted() || !token.equals(Token.read(
          context.getSharedPreferences("genius", Context.MODE_PRIVATE))))
        throw new UserError("Genius connection changed.");
      JSONObject data = get(token, "albums/" + id + "/tracks?per_page=50&page=" + page);
      page = appendTracks(results, data, page);
    }
    return results;
  }
  static int appendTracks(JSONArray results, JSONObject data, int page) throws Exception {
    JSONArray rows = data.getJSONArray("tracks");
    if (rows.length() > 50 || (page > 1 && rows.length() == 0))
      throw new UserError("Album track list unavailable.");
    for (int i = 0; i < rows.length(); i++) {
      JSONObject song = rows.getJSONObject(i).getJSONObject("song");
      results.put(card(song));
    }
    if (data.isNull("next_page")) return 0;
    if (rows.length()==0 || page >= 20 || !(data.opt("next_page") instanceof Number)
        || data.getDouble("next_page") != page + 1) throw new UserError("Incomplete album track list.");
    return page+1;
  }
  private static JSONObject card(JSONObject row) throws JSONException {
    return new JSONObject().put("id", row.getLong("id")).put("title", row.getString("title"))
        .put("artist", row.getJSONObject("primary_artist").getString("name"))
        .put("url", row.getString("url"));
  }
  private static JSONArray search(String token, String query) throws Exception {
    JSONArray hits = get(token, "search?q=" + Uri.encode(query)).getJSONArray("hits"),
              results = new JSONArray();
    for (int i = 0; i < hits.length(); i++) {
      JSONObject row = hits.getJSONObject(i).getJSONObject("result");
      if (!row.has("title") || !row.has("primary_artist"))
        continue;
      results.put(card(row));
    }
    return results;
  }
  private static JSONArray notes(SharedPreferences prefs, String token, long id, BooleanSupplier active)
      throws Exception {
    JSONArray results = new JSONArray();
    for (int page = 1; page <= 20; page++) {
      if (Thread.currentThread().isInterrupted() || (page > 1 && !token.equals(Token.read(prefs)))
          || !active.getAsBoolean())
        throw new UserError("Genius connection changed.");
      JSONArray rows =
          get(token, "referents?song_id=" + id + "&text_format=plain&per_page=50&page=" + page)
              .getJSONArray("referents");
      appendNotes(results, rows);
      if (rows.length() < 50)
        break;
      if (page == 20) throw new UserError("Incomplete annotation response.");
    }
    return results;
  }
  static void appendNotes(JSONArray results, JSONArray rows) throws JSONException {
    for (int i = 0; i < rows.length(); i++) {
      JSONObject row = rows.getJSONObject(i);
      if ("description".equals(row.optString("classification")))
        continue;
      JSONArray annotations = row.getJSONArray("annotations");
      for (int j = 0; j < annotations.length(); j++) {
        JSONObject note = annotations.getJSONObject(j);
        Object plain = note.getJSONObject("body").opt("plain");
        if (!(plain instanceof String) || ((String) plain).trim().isEmpty())
          throw new JSONException("Invalid annotation body");
        String body = (String) plain;
        JSONArray authors = note.optJSONArray("authors");
        JSONObject author = authors == null ? null : authors.optJSONObject(0);
        JSONObject user = author == null ? null : author.optJSONObject("user");
        results.put(new JSONObject()
                .put("id", note.getLong("id"))
                .put("fragment", row.optString("fragment"))
                .put("body", body)
                .put("votes", note.opt("votes_total"))
                .put("state", note.opt("state"))
                .put("verified", Boolean.TRUE.equals(note.opt("verified")))
                .put("url", note.optString("url"))
                .put("author", user == null ? "" : user.optString("name")));
      }
    }
  }
  private static JSONObject get(String token, String path) throws Exception {
    HttpURLConnection conn =
        (HttpURLConnection) new URL("https://api.genius.com/" + path).openConnection();
    conn.setInstanceFollowRedirects(false);
    conn.setUseCaches(false);
    conn.setConnectTimeout(10000);
    conn.setReadTimeout(15000);
    conn.setRequestProperty("Authorization", "Bearer " + token);
    try {
      int code = conn.getResponseCode();
      if (code == 401 || code == 403)
        throw new UserError("Genius rejected access. Reconnect in Settings.");
      if (code != 200)
        throw new UserError("Genius returned HTTP " + code + ". Try again later.");
      try (InputStream input = conn.getInputStream()) {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int n;
        while ((n = input.read(chunk)) != -1) {
          if (data.size() + n > 4000000) throw new UserError("Genius response too large.");
          data.write(chunk, 0, n);
        }
        return new JSONObject(data.toString(UTF_8.name())).getJSONObject("response");
      }
    } finally {
      conn.disconnect();
    }
  }
}
