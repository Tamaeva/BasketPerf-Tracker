package io.github.tamaeva.basketperf;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** Affiche les fichiers du site, embarqués dans l'APK (assets/). */
public class MainActivity extends Activity {
    // Domaine réservé par Android aux fichiers embarqués. Ne pas le changer :
    // les données enregistrées dans l'application y sont rattachées.
    private static final String HOST = "appassets.androidplatform.net";
    private static final int EXPORT = 1, IMPORT = 2, MEDIA = 3, NOTIFY = 4;

    private WebView web;
    private String pendingExport;
    private ValueCallback<Uri[]> pendingImport;
    private PermissionRequest pendingMedia;
    private View fullScreen;
    private WebChromeClient.CustomViewCallback leaveFullScreen;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) pendingExport = state.getString("export");
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.bg));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(true);
        web.addJavascriptInterface(new Bridge(), "BasketPerfApp");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        setContentView(web);
        open(getIntent());
    }

    /** Page demandée par une notification, sinon l'accueil. */
    private void open(Intent intent) {
        String hash = intent.getStringExtra("hash");
        web.loadUrl("https://" + HOST + "/index.html" + (hash != null && hash.matches("[A-Za-z0-9/-]+") ? "#" + hash : ""));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent.hasExtra("hash")) open(intent);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString("export", pendingExport);
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    /** Retour ferme la fenêtre ouverte, puis remonte d'une page, puis quitte. */
    @Override
    public void onBackPressed() {
        if (fullScreen != null) {
            leaveFullScreen.onCustomViewHidden();
            return;
        }
        web.evaluateJavascript("window.appBack ? appBack() : dialog.open ? (dialog.close(), true) : (location.href = 'index.html', true)", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String closed) {
                if (!"true".equals(closed)) finish();
            }
        });
    }

    /** Remet les barres du système, avec les icônes claires ou sombres du thème. */
    private void restoreSystemBars() {
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int flags = dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if (!dark && Build.VERSION.SDK_INT >= 27) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        getWindow().getDecorView().setSystemUiVisibility(flags);
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    private boolean notificationsAllowed() {
        return getSystemService(NotificationManager.class).areNotificationsEnabled();
    }

    /** Ce que les pages peuvent demander à Android : notifications (notifs.js), export (matchs.js). */
    private class Bridge {
        @JavascriptInterface
        public boolean allowed() {
            return notificationsAllowed();
        }

        /** La réponse arrive dans window.onNotifyAnswer. */
        @JavascriptInterface
        public void ask() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, NOTIFY);
                    else answerNotify();
                }
            });
        }

        @JavascriptInterface
        public void openSettings() {
            Intent i = Build.VERSION.SDK_INT >= 26
                    ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())
                    : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null));
            startActivity(i);
        }

        @JavascriptInterface
        public void notify(String tag, String title, String text, String hash) {
            Notifier.show(MainActivity.this, tag, title, text, hash);
        }

        @JavascriptInterface
        public void plan(String json) {
            Notifier.plan(MainActivity.this, json);
        }

        @JavascriptInterface
        public boolean watch(String base, String key, String token, String coachHour) {
            return WatchJob.start(MainActivity.this, base, key, token, coachHour);
        }

        @JavascriptInterface
        public void unwatch() {
            WatchJob.stop(MainActivity.this);
        }

        @JavascriptInterface
        public double lastComment() {
            return Notifier.prefs(MainActivity.this).getLong("comment", 0);
        }

        @JavascriptInterface
        public void setLastComment(double at) {
            Notifier.prefs(MainActivity.this).edit().putLong("comment", (long) at).apply();
        }

        @JavascriptInterface
        public String lastReport() {
            return Notifier.prefs(MainActivity.this).getString("report", "");
        }

        @JavascriptInterface
        public void setLastReport(String day) {
            Notifier.prefs(MainActivity.this).edit().putString("report", day).apply();
        }

        /** Un WebView ne sait pas télécharger un fichier créé par la page. */
        @JavascriptInterface
        public void save(final String name, final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    pendingExport = text;
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE)
                            .setType("application/json")
                            .putExtra(Intent.EXTRA_TITLE, name);
                    try {
                        startActivityForResult(i, EXPORT);
                    } catch (ActivityNotFoundException e) {
                        pendingExport = null;
                        toast("Aucune application ne permet d'enregistrer un fichier.");
                    }
                }
            });
        }
    }

    private class Chrome extends WebChromeClient {
        /** Vidéo en plein écran, barres du système masquées. */
        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (fullScreen != null) {
                callback.onCustomViewHidden();
                return;
            }
            fullScreen = view;
            leaveFullScreen = callback;
            view.setBackgroundColor(0xFF000000);
            addContentView(view, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }

        @Override
        public void onHideCustomView() {
            if (fullScreen == null) return;
            ((ViewGroup) fullScreen.getParent()).removeView(fullScreen);
            fullScreen = null;
            leaveFullScreen = null;
            restoreSystemBars();
        }

        /** Caméra et micro : seulement pour les pages embarquées, après accord de l'utilisateur. */
        @Override
        public void onPermissionRequest(PermissionRequest request) {
            if (!HOST.equals(request.getOrigin().getHost())) {
                request.deny();
                return;
            }
            List<String> missing = new ArrayList<>();
            for (String resource : request.getResources()) {
                String permission = permissionFor(resource);
                if (permission == null) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) missing.add(permission);
            }
            if (missing.isEmpty()) {
                request.grant(request.getResources());
                return;
            }
            if (pendingMedia != null) pendingMedia.deny();
            pendingMedia = request;
            requestPermissions(missing.toArray(new String[0]), MEDIA);
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            if (request == pendingMedia) pendingMedia = null;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pendingImport != null) pendingImport.onReceiveValue(null);
            pendingImport = callback;
            String[] accepted = params.getAcceptTypes();
            boolean video = accepted != null && accepted.length > 0 && accepted[0].startsWith("video/");
            // sinon tous les types : certains téléphones ne reconnaissent pas les .json
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(video ? "video/*" : "*/*");
            try {
                startActivityForResult(i, IMPORT);
            } catch (ActivityNotFoundException e) {
                pendingImport = null;
                toast("Aucune application ne permet de choisir un fichier.");
                return false;
            }
            return true;
        }
    }

    private static String permissionFor(String resource) {
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) return Manifest.permission.CAMERA;
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) return Manifest.permission.RECORD_AUDIO;
        return null;
    }

    private void answerNotify() {
        web.evaluateJavascript("window.onNotifyAnswer && onNotifyAnswer(" + notificationsAllowed() + ")", null);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code == NOTIFY) answerNotify();
        if (code != MEDIA || pendingMedia == null) return;
        PermissionRequest request = pendingMedia;
        pendingMedia = null;
        for (String resource : request.getResources()) {
            if (checkSelfPermission(permissionFor(resource)) != PackageManager.PERMISSION_GRANTED) {
                request.deny();
                return;
            }
        }
        request.grant(request.getResources());
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (request == IMPORT && pendingImport != null) {
            pendingImport.onReceiveValue(uri == null ? null : new Uri[] { uri });
            pendingImport = null;
        } else if (request == EXPORT) {
            String text = pendingExport;
            pendingExport = null;
            if (uri == null || text == null) return;
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
                toast("Matchs exportés.");
            } catch (IOException | RuntimeException e) {
                toast("L'export a échoué. Réessaie dans un autre dossier.");
            }
        }
    }

    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (!HOST.equals(url.getHost())) return null;
            String path = String.valueOf(url.getPath()).replaceFirst("^/", "");
            try {
                return new WebResourceResponse(type(path), "utf-8", getAssets().open(path));
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null,
                        new ByteArrayInputStream(new byte[0]));
            }
        }

        /** Les liens externes s'ouvrent dans le navigateur, jamais dans l'application. */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (HOST.equals(url.getHost()) || !request.isForMainFrame()) return false; // le lecteur YouTube est un cadre
            if ("https".equals(url.getScheme())) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException e) {
                    toast("Aucun navigateur installé.");
                }
            }
            return true;
        }
    }

    private static String type(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".svg")) return "image/svg+xml";
        return "application/octet-stream";
    }
}
