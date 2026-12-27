package com.pbjorklund.liner;

import android.media.MediaDescription;
import android.media.browse.MediaBrowser.MediaItem;
import android.net.Uri;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONObject;

/** Android Auto draws the list. Keep the current line in a fixed row, not a scrolling transcript. */
final class AutoScreen {
  static final String ROOT = "liner", LIVE = "lyrics", SONG = "song", NOTE = "note";
  private final String title, artist, album, line, note, credit;
  private final boolean paused;

  AutoScreen(JSONObject data) {
    title = text(data, "title");
    artist = text(data, "artist");
    album = text(data, "album");
    line = text(data, "line");
    note = text(data, "note");
    credit = text(data, "credit");
    paused = data.optBoolean("paused");
  }

  AutoScreen(String message, String hint) {
    title = artist = album = note = "";
    line = message;
    credit = hint;
    paused = false;
  }

  private static String text(JSONObject obj, String key) {
    String value = obj.optString(key, "");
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
    return LIVE.equals(id) || SONG.equals(id) || NOTE.equals(id);
  }

  private String track() {
    return (paused ? "Paused · " : "") + title + (artist.isEmpty() ? "" : " · " + artist);
  }

  List<MediaItem> rows(String page) {
    if (!page(page)) return Collections.emptyList();
    if (title.isEmpty()) return Collections.singletonList(row("status", line, credit, false));
    List<MediaItem> rows = new ArrayList<>();
    if (LIVE.equals(page)) {
      rows.add(row(SONG, line, track(), true));
      if (!note.isEmpty()) rows.add(row(NOTE, note, credit, true));
    } else if (SONG.equals(page)) {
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
