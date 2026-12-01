package gen.yoga.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.reflect.Method;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "GenYogaNotifications")
public class GenYogaNotificationsPlugin extends Plugin {

    public static final String CHANNEL_CLASS_REMINDERS = "class_reminders";
    public static final String CHANNEL_STUDIO_UPDATES = "studio_updates";

    private static JSObject pendingNotificationData = null;

    public static void ensureNotificationChannels(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }

        int accentColor = Color.parseColor("#AB593D");

        NotificationChannel reminders = new NotificationChannel(
            CHANNEL_CLASS_REMINDERS,
            "Recordatorios de clases",
            NotificationManager.IMPORTANCE_HIGH
        );
        reminders.setDescription("Avisos previos a tus clases y talleres reservados en GEN Yoga.");
        reminders.enableVibration(true);
        reminders.enableLights(true);
        reminders.setLightColor(accentColor);
        reminders.setShowBadge(true);
        manager.createNotificationChannel(reminders);

        NotificationChannel updates = new NotificationChannel(
            CHANNEL_STUDIO_UPDATES,
            "Cambios o cancelaciones del estudio",
            NotificationManager.IMPORTANCE_HIGH
        );
        updates.setDescription("Avisos urgentes ante cambios de horario, sala o cancelaciones del estudio.");
        updates.enableVibration(true);
        updates.enableLights(true);
        updates.setLightColor(accentColor);
        updates.setShowBadge(true);
        manager.createNotificationChannel(updates);
    }

    public static void captureIntentNotificationData(Intent intent) {
        JSObject parsed = extractNotificationExtras(intent);
        if (parsed != null) {
            pendingNotificationData = parsed;
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        JSObject parsed = extractNotificationExtras(intent);
        if (parsed != null) {
            pendingNotificationData = parsed;
            notifyListeners("notificationRouteIntent", parsed, true);
        }
    }

    @PluginMethod
    public void isPushConfigured(PluginCall call) {
        boolean configured = false;
        try {
            Class<?> firebaseAppClass = Class.forName("com.google.firebase.FirebaseApp");
            Method getAppsMethod = firebaseAppClass.getMethod("getApps", Context.class);
            Object appsObj = getAppsMethod.invoke(null, getContext());
            if (appsObj instanceof List<?>) {
                configured = !((List<?>) appsObj).isEmpty();
            }
        } catch (Throwable ignored) {
            configured = false;
        }
        JSObject ret = new JSObject();
        ret.put("configured", configured);
        call.resolve(ret);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.fromParts("package", context.getPackageName(), null));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception ex) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                fallback.setData(Uri.fromParts("package", context.getPackageName(), null));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(fallback);
                call.resolve();
            } catch (Exception fallbackEx) {
                call.reject("Could not open notification settings", fallbackEx);
            }
        }
    }

    private static final String OBS_PREFS = "gy_observability";
    private static final String OBS_CRASHES_KEY = "pending_native_crashes";
    private static volatile boolean uncaughtHandlerInstalled = false;

    public static void installNativeCrashHandler(final Context context) {
        if (context == null || uncaughtHandlerInstalled) {
            return;
        }
        uncaughtHandlerInstalled = true;
        final Context appCtx = context.getApplicationContext();
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            try {
                recordNativeCrashBreadcrumb(
                    appCtx,
                    "native_crash",
                    throwable != null ? throwable.getClass().getSimpleName() : "Throwable",
                    summarizeSafeStack(throwable, thread != null ? thread.getName() : "unknown")
                );
            } catch (Throwable ignored) {}
            if (previous != null) {
                previous.uncaughtException(thread, throwable);
            }
        });
    }

    public static void recordNativeCrashBreadcrumb(Context context, String eventType, String errName, String errSummary) {
        if (context == null) return;
        try {
            SharedPreferences prefs = context.getSharedPreferences(OBS_PREFS, Context.MODE_PRIVATE);
            JSONArray arr;
            try {
                arr = new JSONArray(prefs.getString(OBS_CRASHES_KEY, "[]"));
            } catch (Exception e) {
                arr = new JSONArray();
            }
            JSONObject item = new JSONObject();
            item.put("event_type", eventType != null ? eventType : "native_crash");
            item.put("error_name", errName != null ? errName : "NativeError");
            item.put("error_message", errSummary != null ? errSummary : "Crash sin detalle");
            item.put("os_version", "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
            item.put("ts", System.currentTimeMillis());
            arr.put(item);
            // Mantener solo los últimos 5 breadcrumbs para evitar crecimiento de SharedPreferences.
            while (arr.length() > 5) {
                arr.remove(0);
            }
            prefs.edit().putString(OBS_CRASHES_KEY, arr.toString()).commit();
        } catch (Throwable ignored) {}
    }

    private static String summarizeSafeStack(Throwable throwable, String threadName) {
        StringBuilder sb = new StringBuilder();
        sb.append("thread=").append(threadName != null ? threadName : "main");
        if (throwable != null) {
            String msg = String.valueOf(throwable.getMessage() != null ? throwable.getMessage() : "");
            // Enmascarar posibles correos/tokens antes de persistir
            msg = msg.replaceAll("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}", "[redacted-email]");
            if (msg.length() > 140) msg = msg.substring(0, 140);
            sb.append(" msg=").append(msg);
            StackTraceElement[] stack = throwable.getStackTrace();
            if (stack != null && stack.length > 0) {
                sb.append(" at ");
                int count = Math.min(3, stack.length);
                for (int i = 0; i < count; i++) {
                    if (i > 0) sb.append(" <- ");
                    sb.append(stack[i].getClassName()).append("#").append(stack[i].getMethodName()).append(":").append(stack[i].getLineNumber());
                }
            }
        }
        String res = sb.toString();
        return res.length() > 400 ? res.substring(0, 400) : res;
    }

    @PluginMethod
    public void consumePendingCrashBreadcrumbs(PluginCall call) {
        JSArray events = new JSArray();
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(OBS_PREFS, Context.MODE_PRIVATE);
            String raw = prefs.getString(OBS_CRASHES_KEY, "[]");
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o != null) {
                    events.put(JSObject.fromJSONObject(o));
                }
            }
            if (arr.length() > 0) {
                prefs.edit().remove(OBS_CRASHES_KEY).apply();
            }
        } catch (Throwable ignored) {}
        JSObject ret = new JSObject();
        ret.put("events", events);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAppDiagnosticsInfo(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            PackageInfo pInfo = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            ret.put("platform", "android");
            ret.put("version", pInfo.versionName != null ? pInfo.versionName : "18.5");
            ret.put("build", String.valueOf(PackageInfoCompat.getLongVersionCode(pInfo)));
            ret.put("osVersion", "Android " + Build.VERSION.RELEASE + " (SDK " + Build.VERSION.SDK_INT + ")");
        } catch (Throwable ignored) {
            ret.put("platform", "android");
            ret.put("version", "18.5");
            ret.put("build", "289");
            ret.put("osVersion", "Android");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void consumeInitialNotificationData(PluginCall call) {
        JSObject ret = new JSObject();
        if (pendingNotificationData != null) {
            ret.put("data", pendingNotificationData);
            pendingNotificationData = null;
        }
        call.resolve(ret);
    }

    private static JSObject extractNotificationExtras(Intent intent) {
        if (intent == null || intent.getExtras() == null) {
            return null;
        }
        Bundle extras = intent.getExtras();

        // 1) LocalNotifications payload stored as JSON string
        String localObj = extras.getString("LocalNotificationObject");
        if (localObj != null && !localObj.trim().isEmpty()) {
            try {
                JSONObject json = new JSONObject(localObj);
                JSONObject extraObj = json.optJSONObject("extra");
                if (extraObj != null) {
                    return JSObject.fromJSONObject(extraObj);
                }
            } catch (Exception ignored) {}
        }

        // 2) FCM / Push extras or direct route extras
        boolean hasPushMarker = extras.containsKey("google.message_id")
            || extras.containsKey("route")
            || extras.containsKey("tab")
            || extras.containsKey("clase_id")
            || extras.containsKey("reserva_id")
            || extras.containsKey("notification_type");

        if (!hasPushMarker) {
            return null;
        }

        JSObject out = new JSObject();
        for (String key : extras.keySet()) {
            if (key == null || key.startsWith("google.") || key.startsWith("from") || key.equals("collapse_key")) {
                continue;
            }
            Object val = extras.get(key);
            if (val != null) {
                out.put(key, String.valueOf(val));
            }
        }
        return out.length() > 0 ? out : null;
    }
}
