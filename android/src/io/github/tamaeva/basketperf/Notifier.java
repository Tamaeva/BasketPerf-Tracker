package io.github.tamaeva.basketperf;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Affiche les notifications et programme les rappels. Reçoit aussi l'alarme et le redémarrage du téléphone. */
public class Notifier extends BroadcastReceiver {
    private static final String CHANNEL = "entrainement";

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("notifs", Context.MODE_PRIVATE);
    }

    /** tag : une nouvelle notification de même tag remplace la précédente. hash : page à ouvrir. */
    static void show(Context c, String tag, String title, String text, String hash) {
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        Notification.Builder n;
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Entraînement", NotificationManager.IMPORTANCE_HIGH));
            n = new Notification.Builder(c, CHANNEL);
        } else {
            n = new Notification.Builder(c).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
        }
        // l'adresse distingue les intentions entre elles ; elle n'est jamais chargée
        Intent open = new Intent(c, MainActivity.class).setData(Uri.fromParts("basketperf", hash, null)).putExtra("hash", hash)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        n.setSmallIcon(R.drawable.ic_notif).setColor(0xFFC2410C).setContentTitle(title).setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text)).setAutoCancel(true)
                .setContentIntent(PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        manager.notify(tag, 1, n.build());
    }

    /** Rappels à venir, préparés par notifs.js : [{"at": millisecondes, "text": "…"}] */
    static void plan(Context c, String json) {
        prefs(c).edit().putString("plan", json).putLong("checked", System.currentTimeMillis()).apply();
        arm(c);
    }

    /** Une seule alarme à la fois : la prochaine. */
    private static void arm(Context c) {
        AlarmManager alarms = c.getSystemService(AlarmManager.class);
        PendingIntent alarm = PendingIntent.getBroadcast(c, 0, new Intent(c, Notifier.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        long now = System.currentTimeMillis(), next = Long.MAX_VALUE;
        for (JSONObject r : plan(c)) if (r.optLong("at") > now) next = Math.min(next, r.optLong("at"));
        if (next == Long.MAX_VALUE) alarms.cancel(alarm);
        else if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm);
        else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm); // jusqu'à une heure de retard
    }

    private static JSONObject[] plan(Context c) {
        try {
            JSONArray list = new JSONArray(prefs(c).getString("plan", "[]"));
            JSONObject[] out = new JSONObject[list.length()];
            for (int i = 0; i < out.length; i++) out[i] = list.getJSONObject(i);
            return out;
        } catch (JSONException e) {
            return new JSONObject[0];
        }
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        long now = System.currentTimeMillis(), checked = prefs(c).getLong("checked", now);
        // un rappel manqué de plus de 12 h (téléphone éteint) ne sert plus à rien
        for (JSONObject r : plan(c)) {
            long at = r.optLong("at");
            if (at > checked && at <= now && now - at < 12 * 3600000L) show(c, "rappel", "Entraînement aujourd'hui", r.optString("text"), "jour");
        }
        prefs(c).edit().putLong("checked", now).apply();
        arm(c);
    }
}
