package io.github.tamaeva.basketperf;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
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

/** Affiche les fichiers du site, embarqués dans l'APK (assets/). */
public class MainActivity extends Activity {
    // Domaine réservé par Android aux fichiers embarqués. Ne pas le changer :
    // les matchs enregistrés dans l'application y sont rattachés.
    private static final String HOST = "appassets.androidplatform.net";
    private static final int EXPORT = 1, IMPORT = 2;

    private WebView web;
    private String pendingExport;
    private ValueCallback<Uri[]> pendingImport;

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
        web.loadUrl("https://" + HOST + "/index.html");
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

    /** Retour ferme d'abord le formulaire s'il est ouvert. */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("dialog.open ? (dialog.close(), true) : false", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String closed) {
                if (!"true".equals(closed)) finish();
            }
        });
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    /** Appelé par script.js : un WebView ne sait pas télécharger un fichier créé par la page. */
    private class Bridge {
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
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pendingImport != null) pendingImport.onReceiveValue(null);
            pendingImport = callback;
            // tous les types : certains téléphones ne reconnaissent pas les .json
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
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
            if (HOST.equals(url.getHost())) return false;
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
