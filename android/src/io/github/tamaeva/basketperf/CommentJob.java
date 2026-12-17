package io.github.tamaeva.basketperf;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Application fermée : demande de temps en temps au serveur la date du dernier commentaire.
 * Le jeton utilisé ne donne accès à rien d'autre (voir last_comment dans supabase.sql).
 */
public class CommentJob extends JobService {
    private static final int ID = 1;
    private static final long EVERY = 15 * 60000L; // minimum accepté par Android

    /** Renvoie faux si le serveur a déjà refusé ce jeton. */
    static boolean start(Context c, String base, String key, String token) {
        SharedPreferences p = Notifier.prefs(c);
        if (token.equals(p.getString("refused", null))) return false;
        p.edit().putString("base", base).putString("key", key).putString("token", token).apply();
        JobScheduler jobs = c.getSystemService(JobScheduler.class);
        for (JobInfo j : jobs.getAllPendingJobs()) if (j.getId() == ID) return true;
        jobs.schedule(new JobInfo.Builder(ID, new ComponentName(c, CommentJob.class))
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
                } catch (IOException | RuntimeException e) {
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

    private void check() throws IOException {
        SharedPreferences p = Notifier.prefs(this);
        String token = p.getString("token", null);
        if (token == null) return;
        HttpURLConnection http = (HttpURLConnection) new URL(p.getString("base", "") + "/rest/v1/rpc/last_comment").openConnection();
        String answer;
        try {
            http.setConnectTimeout(15000);
            http.setReadTimeout(15000);
            http.setDoOutput(true);
            http.setRequestProperty("apikey", p.getString("key", ""));
            http.setRequestProperty("Content-Type", "application/json");
            http.getOutputStream().write(("{\"watcher\":\"" + token + "\"}").getBytes(StandardCharsets.UTF_8));
            if (http.getResponseCode() != 200) return;
            answer = read(http.getInputStream()).trim();
        } finally {
            http.disconnect();
        }
        if (!token.equals(p.getString("token", null))) return; // déconnecté entre-temps
        if (answer.equals("null")) {
            p.edit().putString("refused", token).apply();
            stop(this);
            return;
        }
        long last = Long.parseLong(answer);
        if (last <= p.getLong("comment", 0)) return;
        p.edit().putLong("comment", last).apply();
        Notifier.show(this, "commentaire", "Nouveau commentaire", "Ton entraîneur a commenté un de tes exercices.", "jour");
    }

    private static String read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[256];
        for (int n; (n = in.read(part)) > 0 && out.size() < 1024; ) out.write(part, 0, n);
        return out.toString("UTF-8");
    }
}
