package com.pbjorklund.liner;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.content.SharedPreferences;
import android.security.keystore.*;
import android.util.Base64;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

final class Token {
  private static final String NAME = "liner.genius";
  private static SecretKey key() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    if (store.containsAlias(NAME))
      return (SecretKey) store.getKey(NAME, null);
    KeyGenerator gen = KeyGenerator.getInstance("AES", "AndroidKeyStore");
    gen.init(new KeyGenParameterSpec
            .Builder(NAME, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
    return gen.generateKey();
  }
  static void save(SharedPreferences prefs, String value) throws Exception {
    SharedPreferences.Editor change = prefs.edit();
    if (value.isEmpty())
      change.clear();
    else {
      if (!value.matches("[!-~]{1,2048}"))
        throw new Genius.UserError("Invalid token format.");
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(Cipher.ENCRYPT_MODE, key());
      change.putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
      change.putString(
          "secret", Base64.encodeToString(cipher.doFinal(value.getBytes(UTF_8)), Base64.NO_WRAP));
    }
    if (!change.commit() || !read(prefs).equals(value))
      throw new Genius.UserError("Cannot save your token on this device.");
  }
  static String read(SharedPreferences prefs) throws Exception {
    if (!prefs.contains("secret"))
      return "";
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.DECRYPT_MODE, key(),
        new GCMParameterSpec(128, Base64.decode(prefs.getString("iv", ""), Base64.DEFAULT)));
    return new String(
        cipher.doFinal(Base64.decode(prefs.getString("secret", ""), Base64.DEFAULT)), UTF_8);
  }
}
