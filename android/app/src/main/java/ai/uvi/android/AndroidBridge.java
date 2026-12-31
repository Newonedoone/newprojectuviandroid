package ai.uvi.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.webkit.JavascriptInterface;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class AndroidBridge {
  private final Context context;
  private final SharedPreferences preferences;

  AndroidBridge(Context context) {
    this.context = context.getApplicationContext();
    this.preferences =
        this.context.getSharedPreferences("uvi-android-settings", Context.MODE_PRIVATE);
  }

  @JavascriptInterface
  public String getPlatform() {
    return "android";
  }

  @JavascriptInterface
  public String invoke(String domain, String method, String argumentsJson) {
    JSONObject response = new JSONObject();
    try {
      JSONArray arguments = new JSONArray(argumentsJson);
      if ("settings".equals(domain) && "getUiLanguage".equals(method)) {
        String language = preferences.getString("uiLanguage", null);
        response.put("value", language == null ? JSONObject.NULL : language);
      } else if ("settings".equals(domain) && "setUiLanguage".equals(method)) {
        String language = arguments.getString(0);
        preferences.edit().putString("uiLanguage", language).apply();
        response.put("value", language);
      } else if ("theme".equals(domain) && "setPreference".equals(method)) {
        preferences.edit().putString("theme", arguments.getString(0)).apply();
        response.put("value", JSONObject.NULL);
      } else if ("theme".equals(domain) && "isDark".equals(method)) {
        int nightMode =
            context.getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK;
        response.put("value", nightMode == Configuration.UI_MODE_NIGHT_YES);
      } else if ("app-menu".equals(domain) && "setLabels".equals(method)) {
        response.put("value", JSONObject.NULL);
      } else {
        response.put("error", "Android service is not ported yet: " + domain + "." + method);
      }
    } catch (JSONException | IndexOutOfBoundsException error) {
      try {
        response.put("error", "Invalid Android bridge request for " + domain + "." + method);
      } catch (JSONException ignored) {
        return "{\"error\":\"Could not create Android bridge response\"}";
      }
    }
    return response.toString();
  }
}
