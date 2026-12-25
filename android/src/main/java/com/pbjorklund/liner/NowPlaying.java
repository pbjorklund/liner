package com.pbjorklund.liner;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.provider.Settings;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/** The song another app is playing. Reads media sessions only, never notifications. */
final class NowPlaying {
  static final class Off extends Exception {}

  static boolean enabled(Context context) {
    String listeners = Settings.Secure.getString(context.getContentResolver(), "enabled_notification_listeners");
    for (String entry : (listeners == null ? "" : listeners).split(":")) {
      entry = entry.replace("ComponentInfo{", "").replace("}", "");
      if (entry.startsWith(context.getPackageName() + "/")) return true;
    }
    return false;
  }

  static Intent settings() {
    return new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
  }

  /** The playing session, or the most recent one when everything is paused. */
  static JSONObject current(Context context) throws JSONException, Off {
    if (!enabled(context)) throw new Off();
    MediaSessionManager manager =
        (MediaSessionManager) context.getSystemService(Context.MEDIA_SESSION_SERVICE);
    List<MediaController> sessions;
    try {
      sessions = manager.getActiveSessions(null);
    } catch (SecurityException e) {
      throw new Off();
    }
    MediaController pick = null;
    boolean playing = false;
    for (MediaController session : sessions) {
      MediaMetadata meta = session.getMetadata();
      if (meta == null || meta.getString(MediaMetadata.METADATA_KEY_TITLE) == null) continue;
      boolean live = isPlaying(session.getPlaybackState());
      if (pick == null || (live && !playing)) {
        pick = session;
        playing = live;
      }
      if (live) break;
    }
    if (pick == null) return null;
    MediaMetadata meta = pick.getMetadata();
    long duration = meta.getLong(MediaMetadata.METADATA_KEY_DURATION);
    long position = position(pick.getPlaybackState());
    String app = pick.getPackageName();
    try {
      app = context.getPackageManager().getApplicationLabel(
          context.getPackageManager().getApplicationInfo(app, 0)).toString();
    } catch (PackageManager.NameNotFoundException | RuntimeException ignored) {
    }
    return new JSONObject()
        .put("title", meta.getString(MediaMetadata.METADATA_KEY_TITLE))
        .put("artist", meta.getString(MediaMetadata.METADATA_KEY_ARTIST))
        .put("album", meta.getString(MediaMetadata.METADATA_KEY_ALBUM))
        .put("app", app)
        .put("duration", duration < 0 ? 0 : duration)
        .put("position", position)
        .put("playing", playing)
        .put("id", "");
  }

  private static boolean isPlaying(PlaybackState state) {
    return state != null && state.getState() == PlaybackState.STATE_PLAYING;
  }

  /** Android reports a position only when the player sends one. Between reports, a
   * playing track advances by the time since the report first appeared. */
  private static PlaybackState reported;
  private static long reportedAt;
  private static long position(PlaybackState state) {
    long now = System.currentTimeMillis();
    if (state == null) return 0;
    if (state != reported) {
      reported = state;
      reportedAt = now;
    }
    long position = state.getPosition();
    float speed = state.getPlaybackSpeed();
    if (isPlaying(state) && speed > 0)
      position += (now - reportedAt) * Math.min(4, speed);
    return Math.max(0, position);
  }
}
