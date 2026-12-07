package nl.wardesk.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Gravity;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Button;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Locale;
import java.util.regex.Pattern;

public final class MainActivity extends Activity {
    private static final String HOST = "wardesk.pages.dev";
    private static final String ORIGIN = "https://" + HOST;
    private static final String ASSET_PREFIX = "/__android__/";
    private static final String HOME = ORIGIN + ASSET_PREFIX + "index.html";
    private static final Pattern ASSET_PATH = Pattern.compile("[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*");
    private static final Pattern DOT_SEGMENT = Pattern.compile("(?:^|/)\\.{1,2}(?:/|$)");
    private static final Pattern STREMIO_DETAIL =
        Pattern.compile("stremio:///detail/(movie|series)/tt[0-9]{5,12}");
    private static final int REQUEST_LOCATION = 7;

    private FrameLayout root;
    private WebView webView;
    private WebMessagePort aiPort;
    private WebMessagePort iptvPort;
    private SecureValueStore aiCodeStore;
    private SecureValueStore iptvCredentialStore;
    private boolean rendererRecovered;
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private GeolocationPermissions.Callback locationCallback;
    private String locationOrigin;

    @Override
    public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(7, 12, 22));
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
                @Override
                public WindowInsets onApplyWindowInsets(View view, WindowInsets insets) {
                    Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                    view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                    return WindowInsets.CONSUMED;
                }
            });
        }

        if (isApex()) {
            aiCodeStore = new SecureValueStore(this, "wardesk_apex_device_private",
                "wardesk.apex.device.v1", "encrypted_device", 128);
            if (!aiCodeStore.hasValue()) {
                byte[] bytes = new byte[32];
                new java.security.SecureRandom().nextBytes(bytes);
                StringBuilder token = new StringBuilder("apex-device-v1:");
                for (byte b : bytes) token.append(String.format(Locale.US, "%02x", b & 255));
                aiCodeStore.save(token.toString());
            }
        } else {
            aiCodeStore = new SecureValueStore(this, "wardesk_ai_private",
                "wardesk.ai.access.v1", "encrypted_code", 1024);
        }
        iptvCredentialStore = new SecureValueStore(this, "wardesk_iptv_private",
            "wardesk.iptv.credentials.v1", "encrypted_credentials", 8192);
        createWebView(savedState);
    }

    private void createWebView(Bundle savedState) {
        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(7, 12, 22));
        root.addView(webView, matchParent());
        configureWebView();
        if (savedState == null || webView.restoreState(savedState) == null) {
            webView.loadUrl(HOME);
        }
    }

    private boolean isApex() {
        return "nl.wardesk.apex".equals(getPackageName());
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setUserAgentString(settings.getUserAgentString() + " WAR-DESK-Android/" + appVersion() + (isApex() ? " WAR-DESK-APEX/1" : ""));
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!usesPackagedOrigin(uri)) return null;
                String asset = assetPath(uri);
                if (!"GET".equals(request.getMethod()) || asset == null) return missingAsset();
                try {
                    String mime = mimeType(asset);
                    String encoding = mime.startsWith("text/") || mime.startsWith("application/")
                        || "image/svg+xml".equals(mime) ? "UTF-8" : null;
                    return new WebResourceResponse(mime, encoding, 200, "OK",
                        Collections.singletonMap("X-Content-Type-Options", "nosniff"),
                        getAssets().open("wardesk/" + asset));
                } catch (IOException error) {
                    return missingAsset();
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleNavigation(request.getUrl(), request.isForMainFrame());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleNavigation(Uri.parse(url), true);
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                closeStoragePorts();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                Uri page = Uri.parse(url);
                if (view == webView && usesPackagedOrigin(page) && "index.html".equals(assetPath(page))) {
                    if (aiPort == null) aiPort = connectStorage(view, aiCodeStore, "wardesk-ai-storage");
                    if (iptvPort == null) iptvPort = connectStorage(view, iptvCredentialStore, "wardesk-iptv-storage");
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view != webView) return false;
                closeStoragePorts();
                locationCallback = null;
                locationOrigin = null;
                if (fullscreenView != null) root.removeView(fullscreenView);
                fullscreenView = null;
                fullscreenCallback = null;
                root.removeView(view);
                webView = null;
                view.destroy();
                if (!isFinishing() && !isDestroyed()) {
                    if (rendererRecovered) showRecoveryButton();
                    else {
                        rendererRecovered = true;
                        createWebView(null);
                    }
                }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    Toast.makeText(MainActivity.this, "WAR DESK kon niet worden geopend.", Toast.LENGTH_LONG).show();
                }
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                request.deny();
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (!ORIGIN.equals(origin) || locationCallback != null) {
                    callback.invoke(origin, false, false);
                    return;
                }
                if (hasLocationPermission()) {
                    callback.invoke(origin, true, false);
                    return;
                }
                locationOrigin = origin;
                locationCallback = callback;
                requestPermissions(new String[] {
                    Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION
                }, REQUEST_LOCATION);
            }

            @Override
            public void onGeolocationPermissionsHidePrompt() {
                finishLocationRequest(false);
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (fullscreenView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                fullscreenView = view;
                fullscreenCallback = callback;
                webView.setVisibility(View.INVISIBLE);
                root.addView(view, matchParent());
            }

            @Override
            public void onHideCustomView() {
                closeFullscreen();
            }
        });
    }

    private WebMessagePort connectStorage(WebView view, SecureValueStore store, String messageType) {
        WebMessagePort[] channel = view.createWebMessageChannel();
        channel[0].setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override
            public void onMessage(WebMessagePort port, WebMessage message) {
                if (view != webView || (port != aiPort && port != iptvPort)) return;
                String command = message.getData();
                if ("read".equals(command)) {
                    port.postMessage(new WebMessage(store.read()));
                } else if (isApex() && port == aiPort) {
                    port.postMessage(new WebMessage("error"));
                } else if ("clear".equals(command)) {
                    port.postMessage(new WebMessage(store.clear() ? "ok" : "error"));
                } else if (command != null && command.startsWith("save:")) {
                    port.postMessage(new WebMessage(store.save(command.substring(5)) ? "ok" : "error"));
                }
            }
        });
        view.postWebMessage(new WebMessage(messageType, new WebMessagePort[] { channel[1] }),
            Uri.parse(ORIGIN));
        return channel[0];
    }

    private void closeStoragePorts() {
        if (aiPort != null) aiPort.close();
        if (iptvPort != null) iptvPort.close();
        aiPort = null;
        iptvPort = null;
    }

    private String appVersion() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException impossible) {
            return "unknown";
        }
    }

    private void showRecoveryButton() {
        Button retry = new Button(this);
        retry.setText(R.string.retry_webview);
        FrameLayout.LayoutParams centered = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        root.addView(retry, centered);
        retry.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View view) {
                root.removeView(view);
                rendererRecovered = false;
                createWebView(null);
            }
        });
    }

    private boolean handleNavigation(Uri uri, boolean mainFrame) {
        if (usesPackagedOrigin(uri) && "index.html".equals(assetPath(uri))) return false;
        if (!mainFrame) return true;
        if (STREMIO_DETAIL.matcher(uri.toString()).matches()) {
            if (!openExternal(new Intent(Intent.ACTION_VIEW, uri).setPackage("com.stremio.one"))) {
                String detail = uri.getEncodedPath();
                Uri web = Uri.parse("https://web.stremio.com/#" + detail);
                if (!openExternal(new Intent(Intent.ACTION_VIEW, web))) showMissingApp("Stremio");
            }
        } else if ("intent".equalsIgnoreCase(uri.getScheme())) {
            openVlc(uri);
        } else if (isWebUrl(uri) && !usesPackagedOrigin(uri)) {
            if (!openExternal(new Intent(Intent.ACTION_VIEW, uri))) showMissingApp("Browser");
        }
        return true;
    }

    private void openVlc(Uri uri) {
        try {
            Intent requested = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
            Uri stream = requested.getData();
            if (!"org.videolan.vlc".equals(requested.getPackage()) || stream == null ||
                    !isWebUrl(stream) || stream.getUserInfo() != null) return;

            // Reconstruct the intent so received extras, flags and components cannot escape this route.
            Intent playback = new Intent(Intent.ACTION_VIEW);
            playback.setDataAndType(stream, "video/*");
            playback.setPackage("org.videolan.vlc");
            if (!openExternal(playback)) showMissingApp("VLC");
        } catch (URISyntaxException error) {
            showMissingApp("VLC");
        }
    }

    private boolean openExternal(Intent intent) {
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        try {
            startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException error) {
            return false;
        }
    }

    private void showMissingApp(String app) {
        Toast.makeText(this, app + " kon niet worden geopend.", Toast.LENGTH_SHORT).show();
    }

    private static boolean isWebUrl(Uri uri) {
        return ("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))
            && uri.getHost() != null && uri.getUserInfo() == null;
    }

    private static boolean usesPackagedOrigin(Uri uri) {
        return "https".equalsIgnoreCase(uri.getScheme()) && HOST.equalsIgnoreCase(uri.getHost())
            && (uri.getPort() == -1 || uri.getPort() == 443) && uri.getUserInfo() == null;
    }

    private static String assetPath(Uri uri) {
        String path = uri.getEncodedPath();
        if (path == null || !path.startsWith(ASSET_PREFIX)) return null;
        String relative = path.substring(ASSET_PREFIX.length());
        if (relative.isEmpty()) return "index.html";
        if (!ASSET_PATH.matcher(relative).matches() || DOT_SEGMENT.matcher(relative).find()) return null;
        return relative;
    }

    private static String mimeType(String asset) {
        String path = asset.toLowerCase(Locale.ROOT);
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".json") || path.endsWith(".geojson")) return "application/json";
        if (path.endsWith(".svg")) return "image/svg+xml";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    private static WebResourceResponse missingAsset() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
            Collections.singletonMap("Cache-Control", "no-store"),
            new ByteArrayInputStream("Bestand niet beschikbaar".getBytes(StandardCharsets.UTF_8)));
    }

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void finishLocationRequest(boolean allowed) {
        if (locationCallback == null) return;
        GeolocationPermissions.Callback callback = locationCallback;
        String origin = locationOrigin;
        locationCallback = null;
        locationOrigin = null;
        callback.invoke(origin, allowed, false);
    }

    private static FrameLayout.LayoutParams matchParent() {
        return new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
    }

    private void closeFullscreen() {
        if (fullscreenView == null) return;
        root.removeView(fullscreenView);
        fullscreenView = null;
        WebChromeClient.CustomViewCallback callback = fullscreenCallback;
        fullscreenCallback = null;
        webView.setVisibility(View.VISIBLE);
        callback.onCustomViewHidden();
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == REQUEST_LOCATION) finishLocationRequest(hasLocationPermission());
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (fullscreenView != null) closeFullscreen();
        else if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        if (webView != null) webView.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        closeStoragePorts();
        finishLocationRequest(false);
        closeFullscreen();
        if (webView != null) {
            root.removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
