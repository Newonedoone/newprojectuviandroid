package ai.uvi.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.JavascriptInterface;
import java.io.IOException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class AndroidBridge {
  private final Context context;
  private final SharedPreferences preferences;
  private final AndroidProfileService profileService;
  private final AndroidSettingsService settingsService;
  private final AndroidSessionService sessionService;

  AndroidBridge(Context context) {
    this.context = context.getApplicationContext();
    this.preferences =
        this.context.getSharedPreferences("uvi-android-settings", Context.MODE_PRIVATE);
    this.profileService = new AndroidProfileService(preferences);
    this.settingsService = new AndroidSettingsService(this.context, preferences, profileService);
    this.sessionService = new AndroidSessionService(this.context, profileService);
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
      Object value;
      if ("settings".equals(domain)) {
        value = settingsService.invoke(method, arguments);
      } else if ("theme".equals(domain)) {
        value = settingsService.invokeTheme(method, arguments);
      } else if ("profiles".equals(domain)) {
        value = profileService.invoke(method, arguments);
      } else if ("session".equals(domain)) {
        value = sessionService.invoke(method, arguments);
      } else if ("app-menu".equals(domain) && "setLabels".equals(method)) {
        value = null;
      } else {
        throw new UnsupportedOperationException(
            "Android service is not ported yet: " + domain + "." + method);
      }
      response.put("value", value == null ? JSONObject.NULL : value);
    } catch (JSONException | IOException | IllegalArgumentException | UnsupportedOperationException error) {
      try {
        response.put("error", error.getMessage() == null ? "Invalid Android bridge request" : error.getMessage());
      } catch (JSONException ignored) {
        return "{\"error\":\"Could not create Android bridge response\"}";
      }
    }
    return response.toString();
  }
}
