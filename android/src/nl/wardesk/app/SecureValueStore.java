package nl.wardesk.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class SecureValueStore {
    private final SharedPreferences preferences;
    private final String alias;
    private final String valueKey;
    private final int limit;

    SecureValueStore(Context context, String storage, String alias, String valueKey, int limit) {
        preferences = context.getSharedPreferences(storage, Context.MODE_PRIVATE);
        this.alias = alias;
        this.valueKey = valueKey;
        this.limit = limit;
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(alias, null);
        if (existing != null || !create) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(alias,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return generator.generateKey();
    }

    boolean hasValue() { return preferences.contains(valueKey); }

    String read() {
        String stored = preferences.getString(valueKey, "");
        if (stored.isEmpty()) return "";
        try {
            String[] parts = stored.split(":", 2);
            SecretKey key = key(false);
            if (parts.length != 2 || key == null) throw new GeneralSecurityException();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            return "";
        }
    }

    boolean save(String code) {
        if (code.isEmpty() || code.length() > limit) return false;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key(true));
            String iv = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP);
            String encrypted = Base64.encodeToString(cipher.doFinal(code.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
            return preferences.edit().putString(valueKey, iv + ":" + encrypted).commit();
        } catch (Exception ignored) {
            return false;
        }
    }

    boolean clear() {
        if (!preferences.contains(valueKey)) return true;
        return preferences.edit().remove(valueKey).commit();
    }
}
