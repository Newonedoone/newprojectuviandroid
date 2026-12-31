package ai.uvi.android;

import android.content.Context;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class AndroidSessionService {
  private final Context context;
  private final AndroidProfileService profiles;

  AndroidSessionService(Context context, AndroidProfileService profiles) {
    this.context = context;
    this.profiles = profiles;
  }

  Object invoke(String method, JSONArray arguments) throws JSONException, IOException {
    switch (method) {
      case "list":
        return list();
      case "read":
        return read(arguments.getString(0));
      case "append":
        return append(arguments.getString(0), arguments.getJSONObject(1));
      case "appendSummary":
        appendSummary(arguments.getString(0), arguments.getJSONObject(1));
        return null;
      case "rename":
        return rename(arguments.getString(0), arguments.getString(1));
      case "delete":
        delete(arguments.getString(0));
        return null;
      default:
        throw new UnsupportedOperationException("Android service is not ported yet: session." + method);
    }
  }

  private JSONArray list() throws IOException, JSONException {
    File dir = sessionsDirectory();
    JSONArray result = new JSONArray();
    File[] files = dir.listFiles((parent, name) -> name.endsWith(".meta.json"));
    if (files == null) return result;
    List<JSONObject> metas = new ArrayList<>();
    for (File file : files) {
      JSONObject meta = readJson(file);
      if (meta != null) metas.add(meta);
    }
    Collections.sort(metas, Comparator.comparing(
        (JSONObject meta) -> meta.optString("updatedAt", "")).reversed());
    for (JSONObject meta : metas) result.put(meta);
    return result;
  }

  private Object read(String id) throws IOException, JSONException {
    File metaFile = metadataFile(id);
    JSONObject meta = readJson(metaFile);
    if (meta == null) return null;
    JSONArray entries = new JSONArray();
    File log = logFile(id);
    if (log.isFile()) {
      try (BufferedReader reader =
          new BufferedReader(new InputStreamReader(new FileInputStream(log), StandardCharsets.UTF_8))) {
        String line;
        while ((line = reader.readLine()) != null) {
          String trimmed = line.trim();
          if (trimmed.isEmpty()) continue;
          try {
            entries.put(new JSONObject(trimmed));
          } catch (JSONException ignored) {
            // Match desktop behavior: a damaged line does not hide later history.
          }
        }
      }
    }
    return new JSONObject().put("meta", meta).put("entries", entries);
  }

  private JSONObject append(String id, JSONObject message) throws IOException, JSONException {
    validateMessage(message);
    File dir = sessionsDirectory();
    if (!dir.exists() && !dir.mkdirs()) throw new IOException("Could not create session storage");
    String now = Instant.now().toString();
    JSONObject record = new JSONObject(message.toString()).put("ts", now);
    appendJsonLine(logFile(id), record);

    String preview = preview(message.optString("content", ""));
    JSONObject meta = readJson(metadataFile(id));
    if (meta == null) {
      meta = new JSONObject()
          .put("id", id)
          .put("title", preview.isEmpty() ? "New chat" : preview)
          .put("createdAt", now)
          .put("updatedAt", now)
          .put("lastMessage", preview)
          .put("messageCount", 1);
      if (message.has("interaction")) {
        meta.put("titleInteraction", message.get("interaction"));
        meta.put("lastInteraction", message.get("interaction"));
      }
    } else {
      meta.put("updatedAt", now);
      meta.put("messageCount", meta.optInt("messageCount", 0) + 1);
      if (!preview.isEmpty()) {
        meta.put("lastMessage", preview);
        if (message.has("interaction")) meta.put("lastInteraction", message.get("interaction"));
        else meta.remove("lastInteraction");
      }
    }
    writeJson(metadataFile(id), meta);
    return meta;
  }

  private void appendSummary(String id, JSONObject summary) throws IOException, JSONException {
    if (!"summary".equals(summary.optString("type"))
        || summary.optString("summary").isEmpty()) {
      throw new IllegalArgumentException("Invalid summary payload");
    }
    if (summary.has("coversThroughTs") && !(summary.get("coversThroughTs") instanceof String)) {
      throw new IllegalArgumentException("coversThroughTs must be a string");
    }
    if (summary.has("replaces") && !(summary.get("replaces") instanceof Number)) {
      throw new IllegalArgumentException("replaces must be a number");
    }
    if (summary.has("model") && !(summary.get("model") instanceof String)) {
      throw new IllegalArgumentException("model must be a string");
    }
    JSONObject record = new JSONObject(summary.toString()).put("type", "summary").put("ts", Instant.now().toString());
    File dir = sessionsDirectory();
    if (!dir.exists() && !dir.mkdirs()) throw new IOException("Could not create session storage");
    appendJsonLine(logFile(id), record);
  }

  private Object rename(String id, String title) throws IOException, JSONException {
    JSONObject meta = readJson(metadataFile(id));
    if (meta == null) return null;
    String clean = title.trim();
    if (!clean.isEmpty()) {
      meta.put("title", clean);
      meta.remove("titleInteraction");
    }
    writeJson(metadataFile(id), meta);
    return meta;
  }

  private void delete(String id) throws IOException {
    File meta = metadataFile(id);
    File log = logFile(id);
    if (meta.exists() && !meta.delete()) throw new IOException("Could not delete session metadata");
    if (log.exists() && !log.delete()) throw new IOException("Could not delete session log");
  }

  private void validateMessage(JSONObject message) throws JSONException {
    String role = message.optString("role", "");
    if (!"user".equals(role) && !"assistant".equals(role) && !"tool".equals(role)) {
      throw new IllegalArgumentException("Invalid message role");
    }
    if (!(message.opt("content") instanceof String)) {
      throw new IllegalArgumentException("content must be a string");
    }
    if (message.has("via")) {
      String via = message.getString("via");
      if ("interaction".equals(via)) {
        String interaction = message.optString("interaction", "");
        String fact = interactionFact(interaction);
        if (!"user".equals(role) || fact == null || !fact.equals(message.getString("content"))
            || message.has("source") || message.has("toolCalls") || message.has("toolCallId")
            || message.has("type")) {
          throw new IllegalArgumentException("Invalid avatar interaction message");
        }
      } else if (!"text".equals(via) && !"voice".equals(via)) {
        throw new IllegalArgumentException("Invalid message source");
      }
    } else if (message.has("interaction")) {
      throw new IllegalArgumentException("interaction requires via=interaction");
    }
    if (message.has("toolCalls") && !(message.get("toolCalls") instanceof JSONArray)) {
      throw new IllegalArgumentException("toolCalls must be an array");
    }
    if (message.has("name") && !(message.get("name") instanceof String)) {
      throw new IllegalArgumentException("name must be a string");
    }
    if (message.has("toolCallId") && !(message.get("toolCallId") instanceof String)) {
      throw new IllegalArgumentException("toolCallId must be a string");
    }
    if (message.has("source") && !(message.get("source") instanceof String)) {
      throw new IllegalArgumentException("source must be a string");
    }
  }

  private String interactionFact(String interaction) {
    switch (interaction) {
      case "carry": return "The user is carrying you around on the desktop.";
      case "leftHand": return "The user is pulling your left hand.";
      case "rightHand": return "The user is pulling your right hand.";
      case "leftFoot": return "The user is pulling your left foot.";
      case "rightFoot": return "The user is pulling your right foot.";
      default: return null;
    }
  }

  private String preview(String value) {
    String clean = value.replaceAll("\\s+", " ").trim();
    return clean.length() > 80 ? clean.substring(0, 80) + "…" : clean;
  }

  private void appendJsonLine(File file, JSONObject value) throws IOException {
    try (FileOutputStream output = new FileOutputStream(file, true)) {
      output.write(value.toString().getBytes(StandardCharsets.UTF_8));
      output.write('\n');
      output.getFD().sync();
    }
  }

  private JSONObject readJson(File file) throws IOException {
    if (!file.isFile()) return null;
    byte[] bytes;
    try (FileInputStream input = new FileInputStream(file)) {
      bytes = new byte[(int) file.length()];
      int read = input.read(bytes);
      if (read != bytes.length) throw new IOException("Could not read complete session metadata");
    }
    try {
      return new JSONObject(new String(bytes, StandardCharsets.UTF_8));
    } catch (JSONException error) {
      return null;
    }
  }

  private void writeJson(File file, JSONObject value) throws IOException {
    File temporary = new File(file.getParentFile(), file.getName() + ".tmp");
    try (FileOutputStream output = new FileOutputStream(temporary)) {
      output.write(value.toString(2).getBytes(StandardCharsets.UTF_8));
      output.getFD().sync();
    } catch (JSONException error) {
      throw new IOException("Could not serialize session metadata", error);
    }
    if (file.exists() && !file.delete()) throw new IOException("Could not replace session metadata");
    if (!temporary.renameTo(file)) throw new IOException("Could not save session metadata");
  }

  private File sessionsDirectory() {
    return new File(new File(new File(context.getFilesDir(), "profiles"), profiles.activeProfileId()), "sessions");
  }

  private File metadataFile(String id) {
    return sessionFile(id, ".meta.json");
  }

  private File logFile(String id) {
    return sessionFile(id, ".jsonl");
  }

  private File sessionFile(String id, String suffix) {
    if (id == null || !id.matches("[A-Za-z0-9_-]{1,128}")) {
      throw new IllegalArgumentException("Invalid session id");
    }
    return new File(sessionsDirectory(), id + suffix);
  }
}
