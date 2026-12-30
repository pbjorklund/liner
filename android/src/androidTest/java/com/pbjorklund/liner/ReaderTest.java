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
  public void browserSignInIsAvailableUnlessDisabledAtBuildTime() {
    String setting = InstrumentationRegistry.getArguments().getString("linerSignIn");
    assertEquals(!"off".equals(setting), GeniusLogin.ready());
  }

  @Test
  public void browserReplyIsBoundToThisLogin() {
    String state = new String(new char[64]).replace('\0', 'a');
    String receipt = state.replace('a', 'b');
    String origin="https://login.example.test";
    String url="https://api.genius.com/oauth/authorize?client_id=fixture&response_type=code&redirect_uri="
        + origin+"/callback&state="+state+"&scope=";
    assertTrue(GeniusLogin.trusted(android.net.Uri.parse(url),state,origin));
    assertFalse(GeniusLogin.trusted(android.net.Uri.parse(url+"vote"),state,origin));
    assertFalse(GeniusLogin.trusted(android.net.Uri.parse(url.replace("api.genius.com", "api.genius.com.example.test")),state,origin));
    String request="GET /liner/"+state+"/"+receipt+" HTTP/1.1\r\nHost: 127.0.0.1:41234\r\n\r\n";
    assertEquals(receipt,GeniusLogin.receipt(request,state,41234));
    assertNull(GeniusLogin.receipt(request,state,41235));
    assertNull(GeniusLogin.receipt(request,receipt,41234));
    assertNull(GeniusLogin.receipt(request.replace("GET ","POST "),state,41234));
  }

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

  @Test
  public void aPartialPageCannotReplaceStoredNotes() throws Exception {
    JSONArray annotations = new JSONArray().put(note(1)).put(note(2).put("body", new JSONObject()));
    JSONArray rows = new JSONArray().put(new JSONObject().put("fragment", "Station")
        .put("annotations", annotations));
    try {
      Genius.appendNotes(new JSONArray(), rows);
      fail("A broken note should invalidate the page");
    } catch (org.json.JSONException expected) { assertNotNull(expected.getMessage()); }
    JSONObject album = new JSONObject().put("name", "Night Service")
        .put("artist", new JSONObject().put("name", "North Loop"));
    assertEquals("North Loop", Genius.details(album).getString("artist"));
  }

  private JSONObject note(int id) throws Exception {
    return new JSONObject().put("id", id).put("body", new JSONObject().put("plain", "Note"));
  }

  @Test
  public void albumTrackPagesKeepOnlySongMetadataAndRejectLoops() throws Exception {
    JSONObject song = new JSONObject().put("id", 71).put("title", "Westbound")
        .put("private", "discard").put("url", "https://genius.com/songs/71")
        .put("primary_artist", new JSONObject().put("name", "North Loop"));
    JSONObject page = new JSONObject().put("tracks", new JSONArray().put(new JSONObject().put("song",song)));
    JSONArray result = new JSONArray();
    assertEquals(2, Genius.appendTracks(result,page.put("next_page",2),1));
    assertEquals(0, Genius.appendTracks(result,page.put("next_page",JSONObject.NULL),2));
    assertEquals(2, result.length());
    assertEquals("North Loop",result.getJSONObject(0).getString("artist"));
    assertFalse(result.getJSONObject(0).has("private"));
    for (Object invalid : new Object[] {1, 4, "bad", 2.5}) {
      try {
        Genius.appendTracks(new JSONArray(),page.put("next_page",invalid),1);
        fail("Invalid album pagination");
      } catch (Genius.UserError expected) {assertNotNull(expected.getMessage());}
    }
  }

  @Test
  public void lyricsRespectTheWholeRetryInterval() {
    long delay = Lyrics.retryDelay("12");
    assertTrue(delay > 12000 && delay <= 12300);
    assertTrue(Lyrics.retryDelay(null) > 2000);
    assertTrue(Lyrics.retryDelay("invalid") > 2000);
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
    row.put("plainLyrics", "Bridge\nExit");
    assertEquals("Bridge\nExit", ((JSONObject) Lyrics.result(row, 12)).getString("plainLyrics"));
    row.put("lyricsfile", "version: '1.0'").put("hasWordSync", true);
    JSONObject timed = (JSONObject) Lyrics.result(row, 12);
    assertTrue(timed.getBoolean("hasWordSync"));
    assertEquals("version: '1.0'", timed.getString("lyricsfile"));
    assertSame(JSONObject.NULL, Lyrics.result(row, 21));
    assertSame(JSONObject.NULL, Lyrics.result(row.put("instrumental", true), 12));
  }

  @Test
  public void editionSearchUsesOnlyTitleAndArtistAndKeepsPlainLyrics() throws Exception {
    JSONObject track = new JSONObject().put("title", "Wood").put("artist", "Ferry")
        .put("album", "Demo").put("duration", 134900).put("source", "private file");
    assertEquals("https://lrclib.net/api/v2/search?track_name=Wood&artist_name=Ferry",
        Lyrics.endpoint(track, 0, true).toString());
    JSONObject row = new JSONObject().put("id", 17).put("trackName", "Wood").put("artistName", "Ferry")
        .put("duration", 135).put("albumName", "Other").put("instrumental", false)
        .put("hasSyncedLyrics", false).put("hasPlainLyrics", true).put("plainLyrics", "Gate");
    JSONObject result = (JSONObject) Lyrics.result(row, 17);
    assertEquals("Gate", result.getString("plainLyrics"));
    assertEquals(135, result.getJSONObject("recording").getInt("duration"));
    assertFalse(result.has("syncedLyrics"));
    JSONObject candidate = Lyrics.candidates(new JSONArray().put(row)).getJSONArray("candidates").getJSONObject(0);
    assertEquals("Ferry", candidate.getString("artistName"));
    assertTrue(candidate.getBoolean("hasPlainLyrics"));
    assertFalse(candidate.has("plainLyrics"));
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
