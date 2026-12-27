package com.pbjorklund.liner;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.browse.MediaBrowser.MediaItem;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.service.media.MediaBrowserService;
import android.util.Base64;
import java.util.Collections;
import java.util.List;

/** A bound, read-only media browser. The music app keeps audio focus and all transport buttons. */
public final class AutoService extends MediaBrowserService {
  private static final String AUTO = "com.google.android.projection.gearhead";
  // Google UAMP: common/src/main/res/xml/allowed_media_browser_callers.xml, production keys only.
  private static final String[] SIGNERS = {
      "/bAMQ9vei1HLMSqoHTtfoXcTrblLKPWY13+OuJ2s7t8=", "HKjcwL7Ty9hy0st5EgDAKSypl1doqC1na4tCT7ZbUpU="
  };
  private static final AutoScreen OFF = new AutoScreen("Android Auto is off",
      "When parked, turn it on in Liner settings on your phone.");
  private final Handler main = new Handler(Looper.getMainLooper());
  private final SharedPreferences.OnSharedPreferenceChangeListener settingsChanged =
      (prefs, key) -> { if (key == null || AutoLink.ENABLED.equals(key)) stopReader(); };
  private SharedPreferences settings;
  private MediaSession session;
  private AutoReader reader;
  private AutoScreen screen = OFF;

  @Override
  public void onCreate() {
    super.onCreate();
    // Browsers require a token even for browsing only. Never activate this session,
    // publish a fake playing state, or forward commands to another player.
    session = new MediaSession(this, "Liner reader");
    session.setPlaybackState(new PlaybackState.Builder()
        .setState(PlaybackState.STATE_NONE, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 0).build());
    setSessionToken(session.getSessionToken());
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    // An explicit start must not keep this bound service running after unbind.
    stopSelfResult(startId);
    return START_NOT_STICKY;
  }

  static boolean allowed(Context context, String caller, int uid) {
    if (uid == Process.myUid() && context.getPackageName().equals(caller)) return true;
    if (Build.VERSION.SDK_INT < 28 || !AUTO.equals(caller)) return false;
    PackageManager packages = context.getPackageManager();
    try {
      if (packages.getPackageUid(caller, 0) != uid) return false;
      for (String signer : SIGNERS) {
        if (packages.hasSigningCertificate(caller, Base64.decode(signer, Base64.DEFAULT),
            PackageManager.CERT_INPUT_SHA256)) return true;
      }
    } catch (PackageManager.NameNotFoundException | SecurityException ignored) {
      // Fail closed if the caller or its signing history isn't visible.
    }
    return false;
  }

  @Override
  public BrowserRoot onGetRoot(String caller, int uid, Bundle hints) {
    if (!allowed(this, caller, uid)) return null;
    if (special(hints)) return new BrowserRoot("empty", null);
    // An explicit service start or a rejected browser must not open even the sharing settings.
    if (settings == null) {
      settings = AutoLink.settings(this);
      settings.registerOnSharedPreferenceChangeListener(settingsChanged);
    }
    Bundle extras = new Bundle();
    extras.putInt("android.media.browse.CONTENT_STYLE_BROWSABLE_HINT", 1);
    return new BrowserRoot(AutoScreen.ROOT, extras);
  }

  private static boolean special(Bundle hints) {
    return hints != null && (hints.getBoolean(BrowserRoot.EXTRA_RECENT)
        || hints.getBoolean(BrowserRoot.EXTRA_SUGGESTED) || hints.getBoolean(BrowserRoot.EXTRA_OFFLINE));
  }

  @Override
  public void onLoadChildren(String parent, Result<List<MediaItem>> result) {
    if (settings == null || special(getBrowserRootHints())) {
      result.sendResult(Collections.emptyList());
      return;
    }
    if (AutoScreen.ROOT.equals(parent)) {
      result.sendResult(Collections.singletonList(AutoScreen.tab(getPackageName())));
      return;
    }
    if (!AutoScreen.page(parent)) {
      result.sendResult(Collections.emptyList());
      return;
    }
    if (settings.getBoolean(AutoLink.ENABLED, false)) {
      if (reader == null) startReader();
      reader.releaseWaiters();
      renew();
    } else screen = OFF;
    result.sendResult(screen.rows(parent));
  }

  private void startReader() {
    screen = new AutoScreen("Looking for music…", "");
    reader = new AutoReader(this, next -> {
      screen = next;
      refresh();
    }, this::checkSubscription);
    reader.start();
  }

  private void refresh() {
    notifyChildrenChanged(AutoScreen.LIVE);
    notifyChildrenChanged(AutoScreen.SONG);
    notifyChildrenChanged(AutoScreen.CONTEXT);
    notifyChildrenChanged(AutoScreen.NOTE);
  }

  // A host can unsubscribe but stay bound. Only a subscription still on one
  // of these pages will cause Android to request its children again.
  private void renew() {
    main.removeCallbacksAndMessages(null);
    main.postDelayed(this::checkSubscription, 10000);
  }

  private void checkSubscription() {
    main.removeCallbacksAndMessages(null);
    main.postDelayed(this::stopReader, 2000);
    refresh();
  }

  private void stopReader() {
    close();
    refresh();
  }

  private void close() {
    main.removeCallbacksAndMessages(null);
    if (reader != null) reader.close();
    reader = null;
    screen = OFF;
  }

  @Override
  public boolean onUnbind(Intent intent) {
    close();
    return super.onUnbind(intent);
  }

  @Override
  public void onDestroy() {
    if (settings != null) settings.unregisterOnSharedPreferenceChangeListener(settingsChanged);
    close();
    session.release();
    super.onDestroy();
  }
}
