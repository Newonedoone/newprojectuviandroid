package ai.uvi.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import java.util.Iterator;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class AndroidSettingsService {
  private final Context context;
  private final SharedPreferences preferences;
  private final AndroidProfileService profiles;

  AndroidSettingsService(Context context, SharedPreferences preferences, AndroidProfileService profiles) {
    this.context = context;
    this.preferences = preferences;
    this.profiles = profiles;
  }

  Object invoke(String method, JSONArray arguments) throws JSONException {
    switch (method) {
      case "getUiLanguage":
        return preferences.getString("uiLanguage", null);
      case "setUiLanguage":
        return setUiLanguage(arguments.getString(0));
      case "getAvatarAnimation":
        return avatarAnimation();
      case "setAvatarAnimation":
        return setAvatarAnimation(arguments.getString(0), arguments.getString(1), arguments.getBoolean(2));
      case "getVoiceBargeIn":
        return voiceBargeIn();
      case "setVoiceBargeIn":
        return setVoiceBargeIn(objectArgument(arguments));
      case "getMicMode":
        return preferences.getString(profileKey("micMode"), "always");
      case "setMicMode":
        return setMicMode(arguments.getString(0));
      case "getMuted":
        return preferences.getBoolean(profileKey("muted"), true);
      case "setMuted":
        return setBooleanSetting("muted", arguments.getBoolean(0));
      case "getSubtitles":
        return subtitles();
      case "setSubtitles":
        return setSubtitles(objectArgument(arguments));
      case "getWakeWord":
        return wakeWord();
      case "setWakeWord":
        return setWakeWord(objectArgument(arguments));
      case "getAnalyticsEnabled":
        return null;
      case "setAnalyticsEnabled":
        return null;
      default:
        throw new UnsupportedOperationException("Android service is not ported yet: settings." + method);
    }
  }

  Object invokeTheme(String method, JSONArray arguments) throws JSONException {
    switch (method) {
      case "setPreference":
        String preference = arguments.getString(0);
        if (!"light".equals(preference) && !"dark".equals(preference) && !"auto".equals(preference)) {
          throw new IllegalArgumentException("theme must be light|dark|auto");
        }
        preferences.edit().putString("themePreference", preference).apply();
        return null;
      case "isDark":
        String selected = preferences.getString("themePreference", "dark");
        if ("light".equals(selected)) return false;
        if ("dark".equals(selected)) return true;
        int nightMode = context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return nightMode == Configuration.UI_MODE_NIGHT_YES;
      default:
        throw new UnsupportedOperationException("Android service is not ported yet: theme." + method);
    }
  }

  private String setUiLanguage(String language) {
    if (language == null || !language.matches("[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}")) {
      throw new IllegalArgumentException("language must be a BCP 47 locale code");
    }
    preferences.edit().putString("uiLanguage", language).apply();
    return language;
  }

  private JSONObject avatarAnimation() throws JSONException {
    String profileId = profiles.activeProfileId();
    return new JSONObject()
        .put("profileId", profileId)
        .put("openAniGesturesEnabled", preferences.getBoolean(profileKey("openAniGesturesEnabled"), true))
        .put("idleAnimationsEnabled", preferences.getBoolean(profileKey("idleAnimationsEnabled"), true));
  }

  private JSONObject setAvatarAnimation(String profileId, String key, boolean enabled) throws JSONException {
    if (!profileId.equals(profiles.activeProfileId())) {
      throw new IllegalArgumentException("Inactive animation settings owner");
    }
    if (!"openAniGesturesEnabled".equals(key) && !"idleAnimationsEnabled".equals(key)) {
      throw new IllegalArgumentException("Invalid avatar animation setting");
    }
    preferences.edit().putBoolean(AndroidProfileService.settingPrefix(profileId) + key, enabled).apply();
    return avatarAnimation();
  }

  private JSONObject voiceBargeIn() throws JSONException {
    return new JSONObject()
        .put("enabled", preferences.getBoolean(profileKey("bargeInAlways"), false))
        .put("sensitivity", preferences.getString(profileKey("bargeInSensitivity"), "medium"));
  }

  private JSONObject setVoiceBargeIn(JSONObject patch) throws JSONException {
    SharedPreferences.Editor editor = preferences.edit();
    if (patch.has("enabled")) editor.putBoolean(profileKey("bargeInAlways"), requireBoolean(patch, "enabled"));
    if (patch.has("sensitivity")) {
      String sensitivity = patch.getString("sensitivity");
      if (!"low".equals(sensitivity) && !"medium".equals(sensitivity) && !"high".equals(sensitivity)) {
        throw new IllegalArgumentException("sensitivity must be low|medium|high");
      }
      editor.putString(profileKey("bargeInSensitivity"), sensitivity);
    }
    editor.apply();
    return voiceBargeIn();
  }

  private String setMicMode(String mode) {
    if (!"ptt".equals(mode) && !"always".equals(mode)) {
      throw new IllegalArgumentException("mode must be ptt|always");
    }
    preferences.edit().putString(profileKey("micMode"), mode).apply();
    return mode;
  }

  private boolean setBooleanSetting(String key, boolean value) {
    preferences.edit().putBoolean(profileKey(key), value).apply();
    return value;
  }

  private JSONObject subtitles() throws JSONException {
    return new JSONObject()
        .put("enabled", preferences.getBoolean(profileKey("subtitlesEnabled"), false))
        .put("fontSize", preferences.getInt(profileKey("subtitlesFontSize"), 18))
        .put("color", preferences.getString(profileKey("subtitlesColor"), "#ffffff"))
        .put("autoHide", preferences.getBoolean(profileKey("subtitlesAutoHide"), true))
        .put("hideDelaySec", preferences.getInt(profileKey("subtitlesHideDelaySec"), 10));
  }

  private JSONObject setSubtitles(JSONObject patch) throws JSONException {
    SharedPreferences.Editor editor = preferences.edit();
    if (patch.has("enabled")) editor.putBoolean(profileKey("subtitlesEnabled"), requireBoolean(patch, "enabled"));
    if (patch.has("fontSize")) {
      int value = patch.getInt("fontSize");
      if (value < 12 || value > 32) throw new IllegalArgumentException("fontSize must be an integer in 12–32");
      editor.putInt(profileKey("subtitlesFontSize"), value);
    }
    if (patch.has("color")) {
      String value = patch.getString("color");
      if (!value.matches("#[0-9a-fA-F]{6}")) {
        throw new IllegalArgumentException("color must be a hex string like #rrggbb");
      }
      editor.putString(profileKey("subtitlesColor"), value);
    }
    if (patch.has("autoHide")) editor.putBoolean(profileKey("subtitlesAutoHide"), requireBoolean(patch, "autoHide"));
    if (patch.has("hideDelaySec")) {
      int value = patch.getInt("hideDelaySec");
      if (value < 1 || value > 300) throw new IllegalArgumentException("hideDelaySec must be an integer in 1–300");
      editor.putInt(profileKey("subtitlesHideDelaySec"), value);
    }
    editor.apply();
    return subtitles();
  }

  private JSONObject wakeWord() throws JSONException {
    return new JSONObject()
        .put("enabled", preferences.getBoolean(profileKey("wakeWordEnabled"), false))
        .put("name", preferences.getString(profileKey("wakeWordName"), ""));
  }

  private JSONObject setWakeWord(JSONObject patch) throws JSONException {
    JSONObject current = wakeWord();
    boolean enabled = patch.has("enabled") ? requireBoolean(patch, "enabled") : current.getBoolean("enabled");
    String name = current.getString("name");
    if (patch.has("name")) {
      String[] variants = patch.getString("name").split(",");
      StringBuilder normalized = new StringBuilder();
      for (String variant : variants) {
        String clean = variant.replaceAll("\\s+", " ").trim();
        if (!clean.isEmpty()) {
          if (normalized.length() > 0) normalized.append(", ");
          normalized.append(clean);
        }
      }
      name = normalized.toString();
    }
    if (enabled && name.isEmpty()) {
      throw new IllegalArgumentException("wake word name must not be empty while enabled");
    }
    preferences.edit()
        .putBoolean(profileKey("wakeWordEnabled"), enabled)
        .putString(profileKey("wakeWordName"), name)
        .apply();
    return wakeWord();
  }

  private JSONObject objectArgument(JSONArray arguments) throws JSONException {
    if (arguments.length() == 0 || !(arguments.get(0) instanceof JSONObject)) {
      throw new IllegalArgumentException("Settings payload must be an object");
    }
    return arguments.getJSONObject(0);
  }

  private boolean requireBoolean(JSONObject object, String key) throws JSONException {
    Object value = object.get(key);
    if (!(value instanceof Boolean)) throw new IllegalArgumentException(key + " must be a boolean");
    return (Boolean) value;
  }

  private String profileKey(String key) {
    return AndroidProfileService.settingPrefix(profiles.activeProfileId()) + key;
  }
}
