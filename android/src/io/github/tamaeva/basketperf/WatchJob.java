package io.github.tamaeva.basketperf;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Locale;

/**
 * Application fermée : demande de temps en temps au serveur la date du dernier commentaire (joueur)
 * ou le bilan de la veille (entraîneur). Le jeton utilisé ne donne accès à rien d'autre (voir supabase.sql).
 */
public class WatchJob extends JobService {
    private static final int ID = 1;
    private static final long EVERY = 15 * 60000L; // minimum accepté par Android

    /** coachHour : heure du bilan, « 08:00 », ou vide pour le joueur. Renvoie faux si le serveur a déjà refusé ce jeton. */
    static boolean start(Context c, String base, String key, String token, String coachHour) {
        SharedPreferences p = Notifier.prefs(c);
        if (token.equals(p.getString("refused", null))) return false;
        p.edit().putString("base", base).putString("key", key).putString("token", token).putString("coachHour", coachHour).apply();
        JobScheduler jobs = c.getSystemService(JobScheduler.class);
        for (JobInfo j : jobs.getAllPendingJobs()) if (j.getId() == ID) return true;
        jobs.schedule(new JobInfo.Builder(ID, new ComponentName(c, WatchJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(EVERY).setPersisted(true).build());
        return true;
    }

    static void stop(Context c) {
        c.getSystemService(JobScheduler.class).cancel(ID);
        Notifier.prefs(c).edit().remove("token").apply();
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    check();
                } catch (IOException | JSONException | RuntimeException e) {
                    // pas de réseau ou serveur occupé : prochain passage
                } finally {
                    jobFinished(params, false);
                }
            }
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;
    }

    private void check() throws IOException, JSONException {
        SharedPreferences p = Notifier.prefs(this);
        if (p.getString("token", null) == null) return;
        String hour = p.getString("coachHour", "");
        if (hour.isEmpty()) checkComments(p);
        else checkYesterday(p, hour);
    }

    private void checkComments(SharedPreferences p) throws IOException {
        String answer = ask(p, "last_comment", "");
        if (answer == null) return;
        long last = Long.parseLong(answer);
        if (last <= p.getLong("comment", 0)) return;
        p.edit().putLong("comment", last).apply();
        Notifier.show(this, "commentaire", "Nouveau commentaire", "Ton entraîneur a commenté un de tes exercices.", "jour");
    }

    /** Une fois par jour, à partir de l'heure choisie. Mêmes messages que missed() dans notifs.js. */
    private void checkYesterday(SharedPreferences p, String hour) throws IOException, JSONException {
        Calendar c = Calendar.getInstance();
        if (new SimpleDateFormat("HH:mm", Locale.ROOT).format(c.getTime()).compareTo(hour) < 0) return;
        c.add(Calendar.DATE, -1);
        String day = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(c.getTime());
        if (day.equals(p.getString("report", ""))) return;
        String answer = ask(p, "day_report", ",\"on_day\":\"" + day + "\"");
        if (answer == null) return;
        p.edit().putString("report", day).apply();
        JSONObject r = new JSONObject(answer);
        int planned = r.getInt("planned"), done = r.getInt("done"), unplaced = r.getInt("unplaced");
        if (done >= planned && unplaced == 0) return;
        String text = done >= planned ? ""
                : done == 0 ? "Aucun exercice fait hier, sur " + planned + (planned > 1 ? " prévus. " : " prévu. ")
                : done + " sur " + planned + " exercices hier. ";
        if (unplaced > 0) text += unplaced + (unplaced > 1 ? " séances de la semaine jamais placées." : " séance de la semaine jamais placée.");
        Notifier.show(this, "manque", done > 0 && done < planned ? "Entraînement incomplet" : "Entraînement manqué", text.trim(), "jour/" + day);
    }

    /** Réponse du serveur, ou null s'il n'y en a pas d'utilisable. */
    private String ask(SharedPreferences p, String function, String more) throws IOException {
        String token = p.getString("token", null);
        HttpURLConnection http = (HttpURLConnection) new URL(p.getString("base", "") + "/rest/v1/rpc/" + function).openConnection();
        String answer;
        try {
            http.setConnectTimeout(15000);
            http.setReadTimeout(15000);
            http.setDoOutput(true);
            http.setRequestProperty("apikey", p.getString("key", ""));
            http.setRequestProperty("Content-Type", "application/json");
            http.getOutputStream().write(("{\"watcher\":\"" + token + "\"" + more + "}").getBytes(StandardCharsets.UTF_8));
            if (http.getResponseCode() != 200) return null;
            answer = read(http.getInputStream()).trim();
        } finally {
            http.disconnect();
        }
        if (!token.equals(p.getString("token", null))) return null; // déconnecté entre-temps
        if (!answer.equals("null")) return answer;
        p.edit().putString("refused", token).apply(); // jeton expiré : l'application en demandera un autre
        stop(this);
        return null;
    }

    private static String read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[256];
        for (int n; (n = in.read(part)) > 0 && out.size() < 1024; ) out.write(part, 0, n);
        return out.toString("UTF-8");
    }
}
