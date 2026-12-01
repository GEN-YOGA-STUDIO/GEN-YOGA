# ProGuard & R8 Rules for GEN Yoga (Capacitor 8, AndroidX, WebView, Custom Tabs & Push/Local Notifications)

# ==============================================================================
# 1. Capacitor Core, Bridge & Plugins (all @CapacitorPlugin / @PluginMethod)
# ==============================================================================
-keep class com.getcapacitor.** { *; }
-keep class * extends com.getcapacitor.Plugin {
    public <init>(...);
    *;
}
-keep @com.getcapacitor.annotation.CapacitorPlugin class * {
    public <init>(...);
    *;
}
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod public *;
    @com.getcapacitor.annotation.PermissionCallback public *;
    @com.getcapacitor.annotation.ActivityCallback public *;
    @android.webkit.JavascriptInterface public *;
}

# Official Capacitor Plugins (@capacitor/*)
-keep class com.capacitorjs.plugins.** { *; }

# App custom native plugin & MainActivity
-keep class gen.yoga.app.MainActivity { *; }
-keep class gen.yoga.app.GenYogaNotificationsPlugin { *; }

# ==============================================================================
# 2. WebView, Chrome Custom Tabs & AndroidX UI/Core
# ==============================================================================
-keepclassmembers class * extends android.webkit.WebViewClient {
    public void *(android.webkit.WebView, java.lang.String);
    public void *(android.webkit.WebView, java.lang.String, android.graphics.Bitmap);
}
-keepclassmembers class * extends android.webkit.WebChromeClient {
    public void *(android.webkit.WebView, java.lang.String);
}
-keep class androidx.webkit.** { *; }
-keep class androidx.browser.** { *; }
-keep class androidx.core.splashscreen.** { *; }
-keep class androidx.activity.** { *; }

# ==============================================================================
# 3. Serialized Models, Parcelables, Enums & Reflection
# ==============================================================================
-keepclassmembers class * implements java.io.Serializable {
    static final long serialVersionUID;
    private static final java.io.ObjectStreamField[] serialPersistentFields;
    private void writeObject(java.io.ObjectOutputStream);
    private void readObject(java.io.ObjectInputStream);
    java.lang.Object writeReplace();
    java.lang.Object readResolve();
}
-keepclassmembers class * implements android.os.Parcelable {
    public static final ** CREATOR;
}
-keepclassmembers enum * {
    public static **[] values();
    public static ** valueOf(java.lang.String);
}
-keepclassmembers class * {
    @com.google.gson.annotations.SerializedName <fields>;
}

# ==============================================================================
# 4. Deobfuscation & Diagnostics (Google Play mapping.txt + Line Numbers)
# ==============================================================================
-keepattributes Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable,*Annotation*,Exceptions
-renamesourcefileattribute SourceFile

# Strip verbose debug logs in Release while keeping Log.w / Log.e for crash breadcrumbs
-assumenosideeffects class android.util.Log {
    public static boolean isLoggable(java.lang.String, int);
    public static int v(...);
    public static int d(...);
    public static int i(...);
}

# ==============================================================================
# 5. Optional / Compile-Only Third-Party References
# ==============================================================================
-dontwarn org.apache.cordova.**
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.**
