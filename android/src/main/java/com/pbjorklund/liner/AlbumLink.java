package com.pbjorklund.liner;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Never hand a catalog URL or an app-supplied scheme to the Android resolver. */
final class AlbumLink {
  static Uri destination(JSONObject data) {
    if (data.length() != 2 || !(data.opt("service") instanceof String)) return null;
    String service = data.optString("service");
    if (data.opt("albumId") instanceof String) return album(service, data.optString("albumId"));
    if (!(data.opt("search") instanceof String)) return null;
    String term = data.optString("search");
    if (term.length() > 500 || !term.codePoints().anyMatch(Character::isLetterOrDigit)
        || term.codePoints().anyMatch(Character::isISOControl)) return null;
    switch (service) {
      case "TIDAL": return Uri.parse("https://tidal.com/search").buildUpon().appendQueryParameter("q", term).build();
      case "Spotify": return Uri.parse("https://open.spotify.com/search").buildUpon().appendPath(term).build();
      case "Qobuz": return Uri.parse("https://www.qobuz.com/us-en/search").buildUpon().appendQueryParameter("q", term).build();
      default: return null;
    }
  }
  private static Uri album(String service, String id) {
    if (service.equals("TIDAL") && id.matches("[1-9][0-9]{0,18}"))
      return Uri.parse("https://tidal.com/album/" + id);
    if (service.equals("Spotify") && id.matches("[a-zA-Z0-9]{22}"))
      return Uri.parse("https://open.spotify.com/album/" + id);
    if (service.equals("Qobuz") && id.matches("[a-zA-Z0-9]{12,14}"))
      return Uri.parse("https://open.qobuz.com/album/" + id);
    return null;
  }
  static boolean open(Activity activity, String value) throws Genius.UserError {
    Uri uri;
    try {
      uri = destination(new JSONObject(value));
    } catch (org.json.JSONException invalid) {
      uri = null;
    }
    if (uri == null) throw new Genius.UserError("Invalid album destination.");
    Intent intent = new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE);
    FutureTask<Boolean> start = new FutureTask<>(() -> {
      if (activity.isDestroyed() || !activity.hasWindowFocus()) return false;
      activity.startActivity(intent);
      return true;
    });
    activity.runOnUiThread(start);
    try {
      if (start.get(2, TimeUnit.SECONDS)) return true;
    } catch (Exception ignored) {
      start.cancel(false);
    }
    throw new Genius.UserError("Cannot open the album. Check your browser settings.");
  }
}
