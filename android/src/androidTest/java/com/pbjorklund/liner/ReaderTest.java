package com.pbjorklund.liner;

import static org.junit.Assert.*;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public final class ReaderTest {
  @Test
  public void editorialStatusBelongsToEachNote() throws Exception {
    JSONArray annotations = new JSONArray()
        .put(note(1).put("votes_total", -2).put("state", "accepted"))
        .put(note(2).put("votes_total", 0).put("verified", true))
        .put(note(3).put("verified", "false"));
    JSONArray rows = new JSONArray().put(new JSONObject()
        .put("fragment", "Station")
        .put("classification", "verified")
        .put("annotations", annotations));
    JSONArray result = new JSONArray();
    Genius.appendNotes(result, rows);
    assertEquals(3, result.length());
    JSONObject accepted = result.getJSONObject(0);
    assertEquals(-2, accepted.getInt("votes"));
    assertEquals("accepted", accepted.getString("state"));
    assertFalse(accepted.getBoolean("verified"));
    assertTrue(result.getJSONObject(1).getBoolean("verified"));
    assertEquals(0, result.getJSONObject(1).getInt("votes"));
    JSONObject missing = result.getJSONObject(2);
    assertTrue(missing.isNull("state"));
    assertTrue(missing.isNull("votes"));
    assertFalse(missing.getBoolean("verified"));
  }

  private JSONObject note(int id) throws Exception {
    return new JSONObject().put("id", id).put("body", new JSONObject().put("plain", "Note"));
  }

  @Test
  public void lyricsLookupDoesNotSendLocalData() throws Exception {
    JSONObject track = new JSONObject().put("title", "Wood & Water").put("artist", "Ferry")
        .put("album", "Demo").put("duration", 134900).put("source", "private file");
    android.net.Uri search = Lyrics.endpoint(track, 0);
    assertEquals("lrclib.net", search.getHost());
    assertEquals(4, search.getQueryParameterNames().size());
    assertEquals("Wood & Water", search.getQueryParameter("track_name"));
    assertEquals("Ferry", search.getQueryParameter("artist_name"));
    assertEquals("Demo", search.getQueryParameter("album_name"));
    assertEquals("135", search.getQueryParameter("duration"));
    assertEquals("https://lrclib.net/api/get/12", Lyrics.endpoint(track, 12).toString());
    JSONObject row = new JSONObject().put("id", 12).put("syncedLyrics", "[00:02]Bridge");
    assertEquals("[00:02]Bridge", ((JSONObject) Lyrics.result(row, 12)).getString("syncedLyrics"));
    assertSame(JSONObject.NULL, Lyrics.result(row, 21));
    assertSame(JSONObject.NULL, Lyrics.result(row.put("instrumental", true), 12));
  }

  @Test
  public void keystoreRoundTripAndDisconnect() throws Exception {
    Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    SharedPreferences prefs = context.getSharedPreferences("reader-test", Context.MODE_PRIVATE);
    try {
      Token.save(prefs, "test-only");
      assertEquals("test-only", Token.read(prefs));
      assertFalse(prefs.getAll().containsValue("test-only"));
      Token.save(prefs, "");
      assertTrue(Token.read(prefs).isEmpty());
      assertTrue(prefs.getAll().isEmpty());
    } finally {
      context.deleteSharedPreferences("reader-test");
    }
  }
}
