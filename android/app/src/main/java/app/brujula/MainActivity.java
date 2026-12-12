package app.brujula;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.window.OnBackInvokedDispatcher;

/** ¿Cuánto es? para Android: la app web con funciones nativas (USDT en vivo, avisos, widget). */
public class MainActivity extends Activity {
    static final String HOME = "https://angeek747-gif.github.io/Brujula/";
    private static final String HOST = "angeek747-gif.github.io";

    private WebView web;
    private View topBar;
    private View bottomBar;
    private boolean webDark;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Notifier.ensureChannel(this);
        webDark = (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                == android.content.res.Configuration.UI_MODE_NIGHT_YES;

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        topBar = new View(this);
        topBar.setBackgroundColor(Color.parseColor("#0E3B43"));
        web = new WebView(this);
        bottomBar = new View(this);
        root.addView(topBar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0));
        root.addView(web, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        root.addView(bottomBar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0));
        setContentView(root);
        applyBarColors();

        // Pantalla completa (obligatorio en Android 15+): dejamos espacio para las barras del sistema.
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
                topBar.getLayoutParams().height = bars.top;
                bottomBar.getLayoutParams().height = Math.max(bars.bottom, ime.bottom);
                v.setPadding(bars.left, 0, bars.right, 0);
                topBar.requestLayout();
                bottomBar.requestLayout();
                return WindowInsets.CONSUMED;
            });
        }

        web.setBackgroundColor(Color.parseColor(webDark ? "#081D21" : "#F7F2E8"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " BrujulaApp/2");

        web.addJavascriptInterface(new Bridge(this), "BrujulaAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (HOST.equals(uri.getHost()) && uri.getPath() != null && uri.getPath().startsWith("/Brujula")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) { }
                return true;
            }
        });

        // Botón atrás (incluido el gesto predictivo de Android 13+).
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(HOME);

        AlertJobService.reschedule(this);
        WidgetJobService.schedulePeriodic(this);
    }

    @Override
    protected void onPause() {
        super.onPause();
        // Al salir de la app, el widget se pone al día con las mismas tasas que acabas de ver.
        // La app sigue viva unos segundos, así que descargamos directo en vez de esperar un job.
        if (WidgetJobService.hasWidgets(this)) RatesWidget.refreshDirect(this, null);
    }

    private void handleBack() {
        if (web.canGoBack()) web.goBack();
        else finish();
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        handleBack();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    /** Colores e iconos de las barras del sistema según el modo claro/oscuro de la página. */
    void applyBarColors() {
        bottomBar.setBackgroundColor(Color.parseColor(webDark ? "#0F2E35" : "#FFFDF8"));
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.setSystemBarsAppearance(0, WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS);
                c.setSystemBarsAppearance(webDark ? 0 : WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                        WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
            }
        } else {
            getWindow().setNavigationBarColor(Color.parseColor(webDark ? "#0F2E35" : "#FFFDF8"));
        }
    }

    /** Funciones que la página puede usar dentro de la app. */
    static final class Bridge {
        private final MainActivity act;
        private final Context ctx;

        Bridge(MainActivity act) {
            this.act = act;
            this.ctx = act.getApplicationContext();
        }

        @JavascriptInterface
        public void copy(String text) {
            ClipboardManager cm = (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("¿Cuánto es?", text));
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

        /** USDT en vivo desde Binance P2P; responde llamando a window.__brujulaLive(...). */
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
                act.runOnUiThread(() -> act.web.evaluateJavascript(js, null));
            }).start();
        }

        @JavascriptInterface
        public void notify(String title, String body) {
            Notifier.show(ctx, title, body, (int) (System.currentTimeMillis() % 100000));
        }

        @JavascriptInterface
        public void requestNotifications() {
            if (Build.VERSION.SDK_INT >= 33
                    && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                act.runOnUiThread(() -> act.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7));
            }
        }

        /** Guarda alertas y preferencia de aviso BCV para revisarlas en segundo plano. */
        @JavascriptInterface
        public void saveAlerts(String json) {
            ctx.getSharedPreferences(AlertJobService.PREFS, Context.MODE_PRIVATE).edit()
                    .putString("payload", json).apply();
            AlertJobService.reschedule(ctx);
        }

        /** Alertas ya avisadas en segundo plano: {"id": "fecha ISO"}. */
        @JavascriptInterface
        public String getFired() {
            return ctx.getSharedPreferences(AlertJobService.PREFS, Context.MODE_PRIVATE).getString("fired", "{}");
        }

        /** Tasa propia de la app (Bs por $) para el widget calculadora; 0 la borra. */
        @JavascriptInterface
        public void setCustomRate(String rate) {
            double r = 0;
            try { r = Double.parseDouble(rate); } catch (Exception ignored) { }
            CalcWidget.setCustomRate(ctx, r);
        }

        /** Tasa propia guardada en el widget (puede haberse fijado desde ahí), "0" si no hay. */
        @JavascriptInterface
        public String getCustomRate() {
            return Double.toString(CalcWidget.customRate(ctx));
        }

        @JavascriptInterface
        public void setDarkMode(boolean dark) {
            act.runOnUiThread(() -> {
                act.webDark = dark;
                act.applyBarColors();
            });
        }
    }
}
