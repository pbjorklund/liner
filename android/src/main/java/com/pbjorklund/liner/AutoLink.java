package com.pbjorklund.liner;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.JavascriptInterface;

/** The phone owns the opt-in. Never write a file, song, or player key to preferences. */
final class AutoLink {
  static final String ENABLED = "enabled";
  private static volatile AutoLink phone;
  private static volatile Object cleared = new Object();
  private final SharedPreferences preferences;
  private volatile String selection = "";

  AutoLink(Context context) {
    preferences = settings(context);
    phone = this;
  }

  static SharedPreferences settings(Context context) {
    return context.getSharedPreferences("android-auto", Context.MODE_PRIVATE);
  }

  @JavascriptInterface
  public boolean enabled() {
    return preferences.getBoolean(ENABLED, false);
  }

  @JavascriptInterface
  public boolean setEnabled(boolean enabled) {
    if (phone != this) return false;
    if (!enabled) selection = "";
    boolean saved = preferences.edit().putBoolean(ENABLED, enabled).commit();
    if (!saved) preferences.edit().remove(ENABLED).apply();
    return saved;
  }

  @JavascriptInterface
  public void share(String value) {
    if (phone == this) selection = enabled() && value != null ? value : "";
  }

  @JavascriptInterface
  public void forget() {
    selection = "";
    cleared = new Object();
  }

  static Object epoch() { return cleared; }

  static String selection() {
    AutoLink current = phone;
    return current != null && current.enabled() ? current.selection : "";
  }

  void close() {
    if (phone == this) phone = null;
    selection = "";
  }
}
