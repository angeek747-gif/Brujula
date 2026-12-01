package app.brujula;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Brújula para Android: muestra la web publicada, que funciona también sin conexión. */
public class MainActivity extends Activity {
    private static final String HOME = "https://angeek747-gif.github.io/Brujula/";
    private static final String HOST = "angeek747-gif.github.io";
    private WebView web;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#F7F2E8"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " BrujulaApp/1");

        web.addJavascriptInterface(new Bridge(this, web), "BrujulaAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (HOST.equals(uri.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) { }
                return true;
            }
        });

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(HOME);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    /** Funciones que la web puede usar dentro de la app. */
    static final class Bridge {
        private final Context ctx;
        private final WebView web;
        Bridge(Context ctx, WebView web) { this.ctx = ctx.getApplicationContext(); this.web = web; }

        /** Pide el USDT en vivo a Binance P2P desde el teléfono y lo devuelve a la página. */
        @JavascriptInterface
        public void fetchLive() {
            new Thread(() -> {
                String result;
                try {
                    double buy = BinanceP2P.median("BUY");
                    double sell = BinanceP2P.median("SELL");
                    result = "{\"ok\":true,\"buy\":" + buy + ",\"sell\":" + sell + "}";
                } catch (Exception e) {
                    result = "{\"ok\":false}";
                }
                final String js = "window.__brujulaLive && window.__brujulaLive(" + result + ")";
                web.post(() -> web.evaluateJavascript(js, null));
            }).start();
        }

        @JavascriptInterface
        public void copy(String text) {
            ClipboardManager cm = (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Brújula", text));
        }

        @JavascriptInterface
        public void share(String text) {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_TEXT, text);
            Intent chooser = Intent.createChooser(i, "Compartir");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(chooser);
        }
    }
}
