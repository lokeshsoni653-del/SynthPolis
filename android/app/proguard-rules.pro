# SynthPolis Capacitor 8 ProGuard / R8 Keep Rules
# Prevents stripping Capacitor bridge & plugin reflection classes if minifyEnabled is ever toggled on.

-keep class com.getcapacitor.** { *; }
-keep class com.capacitorjs.** { *; }
-keep class me.lokeshkumar.synthpolis.** { *; }
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @android.webkit.JavascriptInterface <methods>;
}
