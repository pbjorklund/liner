package com.pbjorklund.liner;

import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import org.json.JSONException;
import org.json.JSONObject;

/** Read only media sessions, not the contents of notifications. */
final class NowPlaying {
  static final class Off extends Exception {}

  private static ComponentName listener(Context context) {
    return new ComponentName(context, Listening.class);
  }

  static boolean enabled(Context context) {
    ComponentName component = listener(context);
    if (Build.VERSION.SDK_INT >= 27)
      return context.getSystemService(NotificationManager.class)
          .isNotificationListenerAccessGranted(component);
    String listeners = Settings.Secure.getString(context.getContentResolver(), "enabled_notification_listeners");
    if (listeners == null) return false;
    for (String entry : listeners.split(":")) {
      if (component.equals(ComponentName.unflattenFromString(entry))) return true;
    }
    return false;
  }

  static Intent settings() {
    return new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
  }

  static JSONObject current(Context context, boolean withArt) throws JSONException, Off {
    if (!enabled(context)) throw new Off();
    MediaSessionManager manager = context.getSystemService(MediaSessionManager.class);
    JSONObject paused = null;
    try {
      for (MediaController session : manager.getActiveSessions(listener(context))) {
        PlaybackState state = session.getPlaybackState();
        if (state == null) continue;
        boolean playing = state.getState() == PlaybackState.STATE_PLAYING;
        if (!playing && (paused != null || state.getState() != PlaybackState.STATE_PAUSED)) continue;
        MediaMetadata meta = session.getMetadata();
        if (meta == null) continue;
        String title = field(meta, MediaMetadata.METADATA_KEY_TITLE, MediaMetadata.METADATA_KEY_DISPLAY_TITLE);
        if (title.isEmpty()) continue;
        JSONObject track = describe(context, session, state, meta, title);
        if (withArt) track.put("art", artwork(meta));
        if (playing) return track;
        paused = track;
      }
    } catch (SecurityException e) {
      throw new Off();
    }
    return paused;
  }

  private static String field(MediaMetadata meta, String key, String fallback) {
    String value = meta.getString(key);
    if (fallback != null && (value == null || value.trim().isEmpty())) value = meta.getString(fallback);
    return value == null ? "" : value.trim();
  }

  // Use only embedded thumbnails. Never open a URI supplied by another app.
  private static String artwork(MediaMetadata meta) {
    try {
      Bitmap image = meta.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
      if (image == null) image = meta.getBitmap(MediaMetadata.METADATA_KEY_ART);
      if (image == null) image = meta.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON);
      if (image == null) return null;
      int width = image.getWidth(), height = image.getHeight();
      float scale = Math.min(1f, 384f / Math.max(width, height));
      Bitmap small = Bitmap.createScaledBitmap(image, Math.max(1, Math.round(width * scale)),
          Math.max(1, Math.round(height * scale)), true);
      ByteArrayOutputStream bytes = new ByteArrayOutputStream();
      if (!small.compress(Bitmap.CompressFormat.JPEG, 85, bytes)) return null;
      return "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
    } catch (RuntimeException ignored) {
      return null;
    }
  }

  private static JSONObject describe(Context context, MediaController session, PlaybackState state,
      MediaMetadata meta, String title) throws JSONException {
    String app = session.getPackageName();
    PackageManager packages = context.getPackageManager();
    try {
      app = packages.getApplicationLabel(packages.getApplicationInfo(app, 0)).toString();
    } catch (PackageManager.NameNotFoundException | RuntimeException ignored) {
      // Package visibility can limit the label lookup, not the session itself.
    }
    long duration = Math.max(0, meta.getLong(MediaMetadata.METADATA_KEY_DURATION));
    boolean playing = state.getState() == PlaybackState.STATE_PLAYING;
    long position = state.getPosition();
    boolean known = position >= 0;
    long updated = state.getLastPositionUpdateTime();
    float speed = Float.isFinite(state.getPlaybackSpeed()) ? state.getPlaybackSpeed() : 0;
    if (playing && position >= 0 && updated > 0) {
      position += Math.round(Math.max(0, SystemClock.elapsedRealtime() - updated) * (double) speed);
    }
    return new JSONObject().put("title", title)
        .put("artist", field(meta, MediaMetadata.METADATA_KEY_ARTIST, MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE))
        .put("album", field(meta, MediaMetadata.METADATA_KEY_ALBUM, null))
        .put("albumArtist", field(meta, MediaMetadata.METADATA_KEY_ALBUM_ARTIST, null))
        .put("app", app).put("player", session.getPackageName()).put("duration", duration)
        .put("positionKnown", known).put("speed", speed)
        .put("position", Math.max(0, duration > 0 ? Math.min(duration, position) : position))
        .put("playing", playing).put("id", field(meta, MediaMetadata.METADATA_KEY_MEDIA_ID, null));
  }
}
