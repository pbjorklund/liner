package com.pbjorklund.liner;

import android.media.MediaDescription;
import android.media.browse.MediaBrowser.MediaItem;
import android.net.Uri;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** Android Auto controls the layout. Reserve the first two rows for lyrics. */
final class AutoScreen {
  static final String ROOT = "liner", LIVE = "lyrics", SONG = "song", CONTEXT = "context", NOTE = "note";
  private final List<String> lyrics = new ArrayList<>(4);
  private final String title, artist, album, line, note, credit;
  private final boolean paused;

  AutoScreen(JSONObject data) {
    title = text(data, "title");
    artist = text(data, "artist");
    album = text(data, "album");
    note = text(data, "note");
    credit = text(data, "credit");
    paused = data.optBoolean("paused");
    line = readLyrics(data);
  }

  AutoScreen(String message, String hint) {
    title = artist = album = note = "";
    line = message;
    credit = hint;
    paused = false;
  }

  private String readLyrics(JSONObject data) {
    JSONArray lines = data.optJSONArray("lyrics");
    if (lines == null) return text(data, "status");
    int current = data.optInt("current", -1);
    if (lines.length() > 4 || current < 0 || current >= lines.length()) return "Lyrics unavailable";
    for (int i = 0; i < lines.length(); i++) lyrics.add(clean(lines.optString(i, "")));
    String cue = lyrics.get(current);
    lyrics.set(current, (paused ? "Paused · " : "Now · ") + cue);
    return cue;
  }

  private static String text(JSONObject obj, String key) {
    return clean(obj.optString(key, ""));
  }

  private static String clean(String value) {
    return value.replaceAll("[\\p{Cntrl}\\s]+", " ").trim();
  }

  private static String compact(String text, int limit) {
    if (text.codePointCount(0, text.length()) <= limit) return text;
    return text.substring(0, text.offsetByCodePoints(0, limit - 1)).trim() + "…";
  }

  private static MediaItem row(String id, String label, String subtitle, boolean folder) {
    MediaDescription description = new MediaDescription.Builder().setMediaId(id)
        .setTitle(compact(label, 64)).setSubtitle(compact(subtitle, 72)).build();
    return new MediaItem(description, folder ? MediaItem.FLAG_BROWSABLE : 0);
  }

  static MediaItem tab(String packageName) {
    Uri icon = Uri.parse("android.resource://" + packageName + "/drawable/auto_lyrics");
    return new MediaItem(new MediaDescription.Builder().setMediaId(LIVE).setTitle("Lyrics")
        .setIconUri(icon).build(), MediaItem.FLAG_BROWSABLE);
  }

  static boolean page(String id) {
    return LIVE.equals(id) || SONG.equals(id) || CONTEXT.equals(id) || NOTE.equals(id);
  }

  private String track() {
    return (paused ? "Paused · " : "") + title + (artist.isEmpty() ? "" : " · " + artist);
  }

  private MediaItem pair(String id, int start) {
    String second = start + 1 < lyrics.size() ? lyrics.get(start + 1) : "";
    return row(id, lyrics.get(start), second, true);
  }

  private List<MediaItem> liveRows() {
    if (lyrics.isEmpty()) return Collections.singletonList(row(SONG, line, track(), true));
    List<MediaItem> rows = new ArrayList<>();
    // Distinct IDs let both pairs open the song without advertising a seek action.
    rows.add(pair(SONG, 0));
    if (lyrics.size() > 2) rows.add(pair(CONTEXT, 2));
    if (!note.isEmpty()) rows.add(row(NOTE, note, credit, true));
    return rows;
  }

  List<MediaItem> rows(String page) {
    if (!page(page)) return Collections.emptyList();
    if (title.isEmpty()) return Collections.singletonList(row("status", line, credit, false));
    if (LIVE.equals(page)) return liveRows();
    List<MediaItem> rows = new ArrayList<>();
    if (SONG.equals(page) || CONTEXT.equals(page)) {
      rows.add(row("track", title, artist, false));
      rows.add(row("record", paused ? "Paused" : "Playing", album, false));
      rows.add(row("line", line, "Lyrics", false));
    } else {
      rows.add(row("passage", line, track(), false));
      rows.add(row("annotation", credit.isEmpty() ? "No note for this line" : credit, note, false));
    }
    return rows;
  }
}
