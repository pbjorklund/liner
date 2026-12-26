package com.pbjorklund.liner;

import static org.junit.Assert.*;

import android.net.Uri;
import org.json.JSONObject;
import org.junit.Test;

public final class AlbumLinkTest {
  @Test
  public void useOnlyExpectedMusicBrainzHostsAndFields() throws Exception {
    String group = "10000000-0000-4000-8000-000000000001";
    JSONObject request = new JSONObject().put("action", "links").put("value", group);
    Uri endpoint = Uri.parse(Artwork.endpoint(request).toString());
    assertEquals("musicbrainz.org", endpoint.getHost());
    assertEquals(group, endpoint.getQueryParameter("release-group"));
    assertEquals("artist-credits url-rels", endpoint.getQueryParameter("inc"));
    for (String id : new String[]{"../test", group + "&query=title", "------------------------------------"}) {
      try {
        Artwork.endpoint(request.put("value", id));
        fail("Unexpected release identifier");
      } catch (Genius.UserError expected) { assertNotNull(expected.getMessage()); }
    }
    assertFalse(Artwork.allowed(Uri.parse("https://user@archive.org/scan")));
    assertFalse(Artwork.allowed(Uri.parse("https://archive.org.example.test/scan")));
    assertTrue(Artwork.allowed(Uri.parse("https://ia001.archive.org/scan")));
    assertEquals(17, Artwork.seconds("17"));
    assertEquals(-1, Artwork.seconds("busy"));
    assertEquals(1, Artwork.seconds("Wed, 21 Oct 2015 07:28:00 GMT"));
    assertTrue(Artwork.failure(429, 17).getMessage().contains("429. Retry after: 17"));
    assertTrue(Artwork.failure(503, -1).getMessage().contains("503"));
  }

  @Test
  public void externalLinksHaveNoUntrustedSchemeHostOrExtraParameters() throws Exception {
    String term = "North Loop / Night ?service&redirect=x#test";
    for (String service : new String[]{"TIDAL", "Spotify", "Qobuz"}) {
      JSONObject payload = new JSONObject().put("service", service).put("search", term);
      Uri url = AlbumLink.destination(payload);
      assertEquals("https", url.getScheme());
      assertNull(url.getFragment());
      if (service.equals("Spotify")) {
        assertEquals("open.spotify.com", url.getHost());
        assertEquals(2, url.getPathSegments().size());
        assertEquals(term, url.getLastPathSegment());
      } else {
        assertEquals(service.equals("TIDAL") ? "tidal.com" : "www.qobuz.com",url.getHost());
        assertEquals(1, url.getQueryParameterNames().size());
        assertEquals(term, url.getQueryParameter("q"));
      }
      assertNull(AlbumLink.destination(payload.put("albumId", "42")));
      payload.remove("search");
      for (String id : new String[]{"../20", "https://example.test/", "a?query=1", "12\n", ""})
        assertNull(AlbumLink.destination(payload.put("albumId",id)));
    }
    check("Spotify","0123456789abcdefghijKL","open.spotify.com");
    check("Qobuz","123456789abcd","open.qobuz.com");
    check("TIDAL","1201","tidal.com");
  }
  private void check(String service, String id, String host) throws Exception {
    Uri url = AlbumLink.destination(new JSONObject().put("service",service).put("albumId",id));
    assertEquals("https://" + host + "/album/" + id, url.toString());
  }
}
