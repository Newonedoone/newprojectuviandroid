package ai.uvi.android;

import android.content.SharedPreferences;
import java.util.Locale;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class AndroidProfileService {
  private static final String PROFILES_KEY = "profiles";
  private static final String ACTIVE_PROFILE_KEY = "activeProfileId";
  private static final int NAME_MAX = 40;

  private final SharedPreferences preferences;

  AndroidProfileService(SharedPreferences preferences) {
    this.preferences = preferences;
    ensureDefaultProfile();
  }

  String activeProfileId() {
    return preferences.getString(ACTIVE_PROFILE_KEY, null);
  }

  Object invoke(String method, JSONArray arguments) throws JSONException {
    switch (method) {
      case "list":
        return summaries();
      case "create":
        return create(arguments.getString(0), arguments.getJSONObject(1));
      case "rename":
        rename(arguments.getString(0), arguments.getString(1));
        return summaries();
      case "delete":
        delete(arguments.getString(0));
        return summaries();
      case "switch":
        switchTo(arguments.getString(0));
        return null;
      default:
        throw new UnsupportedOperationException("Android service is not ported yet: profiles." + method);
    }
  }

  private void ensureDefaultProfile() {
    JSONArray profiles = readProfiles();
    if (profiles.length() > 0) {
      String activeId = preferences.getString(ACTIVE_PROFILE_KEY, null);
      for (int i = 0; i < profiles.length(); i++) {
        try {
          if (profiles.getJSONObject(i).getString("id").equals(activeId)) return;
        } catch (JSONException error) {
          throw new IllegalStateException("Stored profile registry is invalid", error);
        }
      }
      try {
        preferences.edit()
            .putString(ACTIVE_PROFILE_KEY, profiles.getJSONObject(0).getString("id"))
            .apply();
      } catch (JSONException error) {
        throw new IllegalStateException("Stored profile registry is invalid", error);
      }
      return;
    }
    JSONObject profile = new JSONObject();
    try {
      profile.put("id", UUID.randomUUID().toString());
      profile.put("name", "Uvi");
      profile.put("createdAt", AndroidDateTime.nowIso());
      JSONArray profiles = new JSONArray().put(profile);
      preferences.edit()
          .putString(PROFILES_KEY, profiles.toString())
          .putString(ACTIVE_PROFILE_KEY, profile.getString("id"))
          .apply();
    } catch (JSONException error) {
      throw new IllegalStateException("Could not create the default profile", error);
    }
  }

  private JSONArray readProfiles() {
    String stored = preferences.getString(PROFILES_KEY, "[]");
    try {
      return new JSONArray(stored);
    } catch (JSONException error) {
      throw new IllegalStateException("Stored profile registry is invalid", error);
    }
  }

  private JSONArray summaries() throws JSONException {
    JSONArray profiles = readProfiles();
    JSONArray result = new JSONArray();
    String active = activeProfileId();
    for (int i = 0; i < profiles.length(); i++) {
      JSONObject profile = profiles.getJSONObject(i);
      result.put(new JSONObject()
          .put("id", profile.getString("id"))
          .put("name", profile.getString("name"))
          .put("active", profile.getString("id").equals(active))
          .put("avatarThumbnail", JSONObject.NULL));
    }
    return result;
  }

  private JSONArray create(String name, JSONObject source) throws JSONException {
    String clean = cleanName(name, null);
    String kind = source.getString("kind");
    if (!"default".equals(kind) && !"copy".equals(kind)) {
      throw new IllegalArgumentException("source.kind must be default|copy");
    }
    String fromId = "copy".equals(kind) ? source.getString("fromId") : null;
    if (fromId != null && findProfile(fromId) == null) {
      throw new IllegalArgumentException("Unknown profile: " + fromId);
    }

    String id = UUID.randomUUID().toString();
    SharedPreferences.Editor editor = preferences.edit();
    if (fromId != null) {
      String prefix = settingPrefix(fromId);
      for (String key : preferences.getAll().keySet()) {
        if (key.startsWith(prefix)) {
          Object value = preferences.getAll().get(key);
          String targetKey = settingPrefix(id) + key.substring(prefix.length());
          if (value instanceof Boolean) editor.putBoolean(targetKey, (Boolean) value);
          else if (value instanceof Integer) editor.putInt(targetKey, (Integer) value);
          else if (value instanceof Long) editor.putLong(targetKey, (Long) value);
          else if (value instanceof Float) editor.putFloat(targetKey, (Float) value);
          else if (value instanceof String) editor.putString(targetKey, (String) value);
        }
      }
    }

    JSONArray profiles = readProfiles();
    profiles.put(new JSONObject()
        .put("id", id)
        .put("name", clean)
        .put("createdAt", AndroidDateTime.nowIso()));
    editor.putString(PROFILES_KEY, profiles.toString()).apply();
    return summaries();
  }

  private JSONArray rename(String id, String name) throws JSONException {
    JSONObject found = findProfile(id);
    if (found == null) throw new IllegalArgumentException("Unknown profile: " + id);
    String clean = cleanName(name, id);
    JSONArray profiles = readProfiles();
    for (int i = 0; i < profiles.length(); i++) {
      JSONObject profile = profiles.getJSONObject(i);
      if (id.equals(profile.getString("id"))) profile.put("name", clean);
    }
    preferences.edit().putString(PROFILES_KEY, profiles.toString()).apply();
    return profiles;
  }

  private void delete(String id) throws JSONException {
    if (id.equals(activeProfileId())) {
      throw new IllegalArgumentException("The active profile cannot be deleted");
    }
    JSONArray profiles = readProfiles();
    if (findProfile(id) == null) throw new IllegalArgumentException("Unknown profile: " + id);
    if (profiles.length() <= 1) throw new IllegalArgumentException("The last profile cannot be deleted");

    JSONArray remaining = new JSONArray();
    SharedPreferences.Editor editor = preferences.edit();
    String prefix = settingPrefix(id);
    for (String key : preferences.getAll().keySet()) {
      if (key.startsWith(prefix)) editor.remove(key);
    }
    for (int i = 0; i < profiles.length(); i++) {
      JSONObject profile = profiles.getJSONObject(i);
      if (!id.equals(profile.getString("id"))) remaining.put(profile);
    }
    editor.putString(PROFILES_KEY, remaining.toString()).apply();
  }

  private void switchTo(String id) throws JSONException {
    if (findProfile(id) == null) throw new IllegalArgumentException("Unknown profile: " + id);
    preferences.edit().putString(ACTIVE_PROFILE_KEY, id).apply();
  }

  private String cleanName(String name, String exceptId) throws JSONException {
    String clean = name.trim();
    if (clean.isEmpty()) throw new IllegalArgumentException("Profile name is required");
    if (clean.length() > NAME_MAX) {
      throw new IllegalArgumentException("Profile name is too long (max " + NAME_MAX + " characters)");
    }
    JSONArray profiles = readProfiles();
    for (int i = 0; i < profiles.length(); i++) {
      JSONObject profile = profiles.getJSONObject(i);
      if (!profile.getString("id").equals(exceptId)
          && profile.getString("name").toLowerCase(Locale.ROOT).equals(clean.toLowerCase(Locale.ROOT))) {
        throw new IllegalArgumentException("A profile named \"" + clean + "\" already exists");
      }
    }
    return clean;
  }

  private JSONObject findProfile(String id) throws JSONException {
    JSONArray profiles = readProfiles();
    for (int i = 0; i < profiles.length(); i++) {
      JSONObject profile = profiles.getJSONObject(i);
      if (id.equals(profile.getString("id"))) return profile;
    }
    return null;
  }

  static String settingPrefix(String profileId) {
    return "profile:" + profileId + ":";
  }
}
