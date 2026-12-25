package io.github.erikfazlla.sunspot;

import android.content.Context;
import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Lets the web part of the app fill the home-screen widget and hear about taps on it. */
@CapacitorPlugin(name = "SunWidget")
public class SunWidgetPlugin extends Plugin {

    @Override
    public void load() {
        reportTap(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        reportTap(intent);
    }

    private void reportTap(Intent intent) {
        String tab = intent == null ? null : intent.getStringExtra(SunWidget.TAB);
        // Opened again from the list of recent apps, the old intent comes along.
        if (tab == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        // Kept until the page listens: a tap may be what starts the app.
        notifyListeners("tap", new JSObject().put("tab", tab), true);
    }

    @PluginMethod
    public void save(PluginCall call) {
        String plan = call.getString("plan");
        if (plan == null) {
            call.reject("No plan given");
            return;
        }
        getContext().getSharedPreferences(SunWidget.PREFS, Context.MODE_PRIVATE).edit().putString(SunWidget.PLAN, plan).apply();
        SunWidget.refresh(getContext());
        call.resolve();
    }
}
