package gen.yoga.app;

import android.content.ComponentCallbacks2;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewParent;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.annotation.NonNull;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Logger;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    private static final int WEBVIEW_SAFE_AREA_PASSTHROUGH_MIN = 140;
    private static final int COLOR_SPLASH_BG = Color.parseColor("#26160C");
    private static final int COLOR_APP_BG = Color.parseColor("#F6F1E8");

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Enable Edge-to-Edge across Android 10-16 (API 29-36) before super.onCreate
        EdgeToEdge.enable(
            this,
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        );

        registerPlugin(GenYogaNotificationsPlugin.class);
        GenYogaNotificationsPlugin.installNativeCrashHandler(this);
        GenYogaNotificationsPlugin.captureIntentNotificationData(getIntent());
        GenYogaNotificationsPlugin.ensureNotificationChannels(this);

        super.onCreate(savedInstanceState);

        applySystemBarsAndCutout();

        if (getBridge() == null || getBridge().getWebView() == null) {
            return;
        }

        final WebView webView = getBridge().getWebView();
        configureWebView(webView);
        installInsetsFallbackIfNeeded(webView);
        installWebViewLifecycleGuards(webView);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        GenYogaNotificationsPlugin.captureIntentNotificationData(intent);
    }

    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applySystemBarsAndCutout();
        if (getBridge() != null && getBridge().getWebView() != null) {
            ViewCompat.requestApplyInsets(getBridge().getWebView());
        }
    }

    private void applySystemBarsAndCutout() {
        Window window = getWindow();
        if (window == null) return;

        WindowCompat.setDecorFitsSystemWindows(window, false);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(true);
            controller.setAppearanceLightNavigationBars(true);
        }
    }

    @SuppressWarnings("deprecation")
    private void configureWebView(WebView webView) {
        // Keep hardware acceleration from <application android:hardwareAccelerated="true">
        // without forcing an extra offscreen hardware FBO layer that can stall on IME resize.
        webView.setLayerType(View.LAYER_TYPE_NONE, null);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setBackgroundColor(COLOR_SPLASH_BG);

        WebSettings settings = webView.getSettings();
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);

        // Disable accidental pinch / double-tap zoom inside native WebView
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        // Hardened WebView file/content & mixed-content security
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setSavePassword(false);
        settings.setSaveFormData(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }
    }

    private void installInsetsFallbackIfNeeded(WebView webView) {
        // Capacitor 8's SystemBars plugin passes insets to WebView on WebView >= 140,
        // and pads the container natively on API 35+ when WebView < 140.
        // On Android 10-14 (API < 35) with older WebView < 140, SystemBars leaves padding at 0
        // and zeroes CSS safe-area insets; pad the parent container natively here so bars,
        // cutouts, and IME never overlap content.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            return;
        }
        if (getWebViewMajorVersion() >= WEBVIEW_SAFE_AREA_PASSTHROUGH_MIN) {
            return;
        }

        ViewParent parent = webView.getParent();
        if (!(parent instanceof View)) {
            return;
        }
        View container = (View) parent;
        ViewCompat.setOnApplyWindowInsetsListener(container, (v, insets) -> {
            Insets sys = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            boolean keyboardVisible = insets.isVisible(WindowInsetsCompat.Type.ime());

            v.setPadding(
                sys.left,
                sys.top,
                sys.right,
                keyboardVisible ? Math.max(ime.bottom, sys.bottom) : sys.bottom
            );

            return new WindowInsetsCompat.Builder(insets)
                .setInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                    Insets.of(0, 0, 0, 0)
                )
                .build();
        });
        ViewCompat.requestApplyInsets(container);
    }

    private void installWebViewLifecycleGuards(final WebView webView) {
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageCommitVisible(WebView view, String url) {
                // Transition background from splash cacao (#26160C) to warm cream (#F6F1E8)
                // once first paint is committed so IME resize / transitions never flash white or brown.
                view.setBackgroundColor(COLOR_APP_BG);
                Window window = getWindow();
                if (window != null) {
                    window.getDecorView().setBackgroundColor(COLOR_APP_BG);
                }
                ViewCompat.requestApplyInsets(view);
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                boolean didCrash = detail != null && detail.didCrash();
                Logger.warn("WebView render process gone (didCrash=" + didCrash + "), reloading safely.");
                GenYogaNotificationsPlugin.recordNativeCrashBreadcrumb(
                    MainActivity.this,
                    "webview_crash",
                    didCrash ? "WebViewRendererCrash" : "WebViewRendererKilled",
                    "RenderProcessGone didCrash=" + didCrash
                );
                view.post(() -> {
                    if (!isFinishing() && !isDestroyed()) {
                        view.reload();
                    }
                });
                return true;
            }
        });
    }

    private int getWebViewMajorVersion() {
        try {
            PackageInfo info = WebViewCompat.getCurrentWebViewPackage(this);
            if (info != null && info.versionName != null) {
                String[] parts = info.versionName.split("\\.");
                if (parts.length > 0) {
                    return Integer.parseInt(parts[0]);
                }
            }
        } catch (Exception ignored) {
            // Fall back safely to 0 so native padding guard applies.
        }
        return 0;
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        // Only trim non-essential RAM cache under actual memory pressure, not on UI_HIDDEN.
        if (level >= ComponentCallbacks2.TRIM_MEMORY_MODERATE || level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL) {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().clearCache(false);
            }
        }
    }
}
