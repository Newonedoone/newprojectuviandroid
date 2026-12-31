package ai.uvi.android;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.WebResourceResponse;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;
import java.io.ByteArrayInputStream;
import java.util.Collections;

public final class MainActivity extends Activity {
  private static final String ASSET_HOST = "appassets.androidplatform.net";
  private static final String ASSET_URL =
      "https://" + ASSET_HOST + "/renderer/index.html";
  private WebView webView;

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);

    webView = new WebView(this);
    webView.getSettings().setJavaScriptEnabled(true);
    webView.getSettings().setDomStorageEnabled(true);
    webView.getSettings().setAllowFileAccess(false);
    webView.getSettings().setAllowContentAccess(false);
    webView.setWebViewClient(new WebViewClient() {
      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        return !("https".equals(uri.getScheme()) && ASSET_HOST.equals(uri.getHost()));
      }

      @Override
      public WebResourceResponse shouldInterceptRequest(
          WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!("https".equals(uri.getScheme()) && ASSET_HOST.equals(uri.getHost()))) {
          return super.shouldInterceptRequest(view, request);
        }

        String path = uri.getPath();
        String assetPath;
        if (path.startsWith("/renderer/")) {
          assetPath = path.substring(1);
        } else {
          assetPath = "renderer/index.html";
        }
        if (assetPath.contains("..")) {
          return notFound();
        }

        try {
          return new WebResourceResponse(
              mimeType(assetPath),
              "UTF-8",
              MainActivity.this.getAssets().open(assetPath));
        } catch (IOException error) {
          return notFound();
        }
      }

      private WebResourceResponse notFound() {
        return new WebResourceResponse(
            "text/plain",
            "UTF-8",
            404,
            "Not Found",
            Collections.emptyMap(),
            new ByteArrayInputStream(new byte[0]));
      }
    });
    webView.addJavascriptInterface(new AndroidBridge(this), "UviAndroid");
    setContentView(
        webView,
        new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT));
    webView.loadUrl(ASSET_URL);
  }

  @Override
  public void onBackPressed() {
    if (webView != null && webView.canGoBack()) {
      webView.goBack();
      return;
    }
    super.onBackPressed();
  }

  @Override
  protected void onDestroy() {
    if (webView != null) {
      webView.destroy();
      webView = null;
    }
    super.onDestroy();
  }

  private static String mimeType(String assetPath) {
    if (assetPath.endsWith(".html")) return "text/html";
    if (assetPath.endsWith(".js")) return "application/javascript";
    if (assetPath.endsWith(".css")) return "text/css";
    if (assetPath.endsWith(".json")) return "application/json";
    if (assetPath.endsWith(".svg")) return "image/svg+xml";
    if (assetPath.endsWith(".png")) return "image/png";
    if (assetPath.endsWith(".jpg") || assetPath.endsWith(".jpeg")) return "image/jpeg";
    if (assetPath.endsWith(".webp")) return "image/webp";
    if (assetPath.endsWith(".woff2")) return "font/woff2";
    if (assetPath.endsWith(".wasm")) return "application/wasm";
    return "application/octet-stream";
  }
}
