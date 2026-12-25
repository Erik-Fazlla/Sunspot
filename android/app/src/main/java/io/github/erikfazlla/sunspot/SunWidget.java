package io.github.erikfazlla.sunspot;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The home-screen widget: one band per saved place, yellow in the sun and blue
 * in the shade. The app works out the coming days (src/lib/widgetPlan.ts) and
 * stores them here; the widget only shows the line that holds now.
 */
public class SunWidget extends AppWidgetProvider {

    static final String PREFS = "sun_widget";
    static final String PLAN = "plan";
    /** Which tab a tap opens. */
    static final String TAB = "io.github.erikfazlla.sunspot.TAB";

    private static final String NEXT = "io.github.erikfazlla.sunspot.WIDGET_NEXT";
    /** Room for the name and two lines: in a narrow widget the time wraps to the second. */
    private static final int BAND_DP = 68;

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (NEXT.equals(intent.getAction())) refresh(context);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        refresh(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        refresh(context);
    }

    @Override
    public void onDisabled(Context context) {
        context.getSystemService(AlarmManager.class).cancel(nextIntent(context));
    }

    /** Draw every placed widget for this moment, and plan the next change. */
    static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, SunWidget.class));
        if (ids.length == 0) return;
        long now = System.currentTimeMillis();
        JSONObject plan = readPlan(context);
        for (int id : ids) manager.updateAppWidget(id, draw(context, plan, now, bandsIn(context, manager.getAppWidgetOptions(id))));

        long next = nextChange(plan, now);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        // Does not wake the phone: nobody sees the widget while it sleeps.
        if (next > 0) alarms.set(AlarmManager.RTC, next, nextIntent(context));
        else alarms.cancel(nextIntent(context));
    }

    private static JSONObject readPlan(Context context) {
        String stored = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(PLAN, null);
        try {
            return stored == null ? new JSONObject() : new JSONObject(stored);
        } catch (JSONException error) {
            return new JSONObject();
        }
    }

    private static int bandsIn(Context context, Bundle options) {
        boolean upright = context.getResources().getConfiguration().orientation != Configuration.ORIENTATION_LANDSCAPE;
        int height = options.getInt(
            upright ? AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT : AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT
        );
        return height == 0 ? 2 : Math.max(1, height / BAND_DP);
    }

    private static RemoteViews draw(Context context, JSONObject plan, long now, int bands) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.sun_widget);
        views.removeAllViews(R.id.widget_bands);
        JSONArray places = plan.optJSONArray("places");
        if (places == null || places.length() == 0) {
            views.addView(R.id.widget_bands, action(context, R.string.widget_empty, "saved"));
            return views;
        }
        if (now >= plan.optLong("end")) {
            views.addView(R.id.widget_bands, action(context, R.string.widget_old, "saved"));
            return views;
        }
        // The last band leads to the answer for where the user stands, when there is room for both.
        int shown = Math.min(places.length(), Math.max(1, bands - 1));
        for (int i = 0; i < shown; i++) {
            JSONObject place = places.optJSONObject(i);
            JSONObject step = place == null ? null : stepAt(place.optJSONArray("steps"), now);
            if (step != null) views.addView(R.id.widget_bands, band(context, place.optString("name"), step));
        }
        if (bands > shown) views.addView(R.id.widget_bands, action(context, R.string.widget_here, "here"));
        return views;
    }

    /** The last step that has begun. A clock turned back shows the first one. */
    private static JSONObject stepAt(JSONArray steps, long now) {
        JSONObject current = null;
        for (int i = 0; steps != null && i < steps.length(); i++) {
            JSONObject step = steps.optJSONObject(i);
            if (step == null || (current != null && step.optLong("at") > now)) break;
            current = step;
        }
        return current;
    }

    private static long nextChange(JSONObject plan, long now) {
        long end = plan.optLong("end");
        long next = end > now ? end : 0;
        JSONArray places = plan.optJSONArray("places");
        for (int i = 0; places != null && i < places.length(); i++) {
            JSONObject place = places.optJSONObject(i);
            JSONArray steps = place == null ? null : place.optJSONArray("steps");
            for (int j = 0; steps != null && j < steps.length(); j++) {
                JSONObject step = steps.optJSONObject(j);
                long at = step == null ? 0 : step.optLong("at");
                if (at > now && at < next) next = at;
            }
        }
        return next;
    }

    private static RemoteViews band(Context context, String name, JSONObject step) {
        String state = step.optString("state");
        boolean isSun = "sun".equals(state);
        int ink = isSun ? 0xFF1B2233 : 0xFFFFFFFF;
        int ground = isSun ? R.drawable.widget_sun : "shade".equals(state) ? R.drawable.widget_shade : R.drawable.widget_night;
        RemoteViews band = new RemoteViews(context.getPackageName(), R.layout.sun_widget_band);
        band.setInt(R.id.widget_band, "setBackgroundResource", ground);
        band.setTextViewText(R.id.widget_name, name);
        band.setTextColor(R.id.widget_name, ink);
        // What the clouds leave of the sun; only known for a day or two ahead.
        String note = step.optString("note");
        band.setTextViewText(R.id.widget_note, note);
        band.setTextColor(R.id.widget_note, ink);
        band.setViewVisibility(R.id.widget_note, note.isEmpty() ? View.GONE : View.VISIBLE);
        band.setTextViewText(R.id.widget_text, step.optString("text"));
        band.setTextColor(R.id.widget_text, ink);
        band.setOnClickPendingIntent(R.id.widget_band, openApp(context, "saved"));
        return band;
    }

    private static RemoteViews action(Context context, int text, String tab) {
        RemoteViews action = new RemoteViews(context.getPackageName(), R.layout.sun_widget_action);
        action.setTextViewText(R.id.widget_action, context.getString(text));
        action.setOnClickPendingIntent(R.id.widget_action, openApp(context, tab));
        return action;
    }

    private static PendingIntent openApp(Context context, String tab) {
        // The action makes the two taps different intents; extras alone would not.
        Intent intent = new Intent(context, MainActivity.class)
            .setAction("io.github.erikfazlla.sunspot.OPEN_" + tab)
            .putExtra(TAB, tab)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent nextIntent(Context context) {
        Intent intent = new Intent(context, SunWidget.class).setAction(NEXT);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
