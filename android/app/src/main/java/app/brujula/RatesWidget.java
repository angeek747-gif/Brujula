package app.brujula;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Widget de pantalla de inicio: dólar BCV, euro BCV y USDT P2P, con la hora de actualización. */
public class RatesWidget extends AppWidgetProvider {
    static final String ACTION_REFRESH = "app.brujula.WIDGET_REFRESH";
    /** Alarma de respaldo: actualiza sin mostrar "Actualizando…". */
    static final String ACTION_TICK = "app.brujula.WIDGET_TICK";
    private static final long STALE_MS = 15 * 60 * 1000L;
    private static final String DATA_URL = "https://angeek747-gif.github.io/Brujula/data/latest.json";
    private static final String PREFS = "brujula_widget";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        render(context, null, null);              // muestra al instante lo último guardado
        WidgetJobService.schedulePeriodic(context);
        refreshDirect(context, goAsync());        // descarga ya, sin esperar al JobScheduler
    }

    @Override
    public void onEnabled(Context context) {
        WidgetJobService.schedulePeriodic(context);
    }

    @Override
    public void onDisabled(Context context) {
        WidgetJobService.schedulePeriodic(context); // la cancela si ya no queda ningún widget
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (ACTION_REFRESH.equals(intent.getAction())) {
            render(context, null, "Actualizando…");
            WidgetJobService.schedulePeriodic(context);
            refreshDirect(context, goAsync());
        } else if (ACTION_TICK.equals(intent.getAction())) {
            if (WidgetJobService.hasWidgets(context) && isStale(context)) refreshDirect(context, goAsync());
        }
    }

    /**
     * Descarga en un hilo propio mientras el receptor sigue vivo (goAsync).
     * No depende del JobScheduler, que muchos teléfonos retrasan o bloquean con el ahorro de batería.
     * Si no se pudo descargar, deja un job de respaldo que reintenta cuando haya internet.
     */
    static void refreshDirect(Context context, PendingResult pending) {
        final Context app = context.getApplicationContext();
        new Thread(() -> {
            boolean ok = false;
            try { ok = fetchAndRender(app); }
            catch (Exception ignored) { }
            finally {
                if (!ok) WidgetJobService.refreshNow(app);
                if (pending != null) pending.finish();
            }
        }).start();
    }

    /**
     * Descarga las tasas y redibuja el widget. Se llama desde WidgetJobService (hilo de fondo).
     * Devuelve false si no se pudo bajar nada nuevo (se muestran las últimas guardadas).
     */
    static boolean fetchAndRender(Context context) {
        final Context app = context.getApplicationContext();
        SharedPreferences sp = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String json = null;
        try {
            json = download(DATA_URL + "?t=" + System.currentTimeMillis());
            new JSONObject(json); // valida que sea JSON antes de guardarlo
            sp.edit().putString("json", json).apply();
        } catch (Exception e) {
            json = null;
        }
        boolean fresh = json != null;
        if (fresh) sp.edit().putLong("fetchedAt", System.currentTimeMillis()).apply();
        if (json == null) json = sp.getString("json", null);
        if (fresh) render(app, json, null);      // pinta ya lo de GitHub; Binance puede tardar
        String merged = withLiveUsdt(json);
        boolean live = merged != null && !merged.equals(json);
        if (live) sp.edit().putString("json", merged).apply();
        String status = null;
        if (!fresh && !live) status = timeOfJson(merged) + " · sin conexión";
        render(app, merged, status);
        return fresh || live;
    }

    /** ¿Pasaron más de 15 min desde la última descarga buena? */
    static boolean isStale(Context context) {
        long at = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong("fetchedAt", 0);
        return System.currentTimeMillis() - at > STALE_MS;
    }

    static String timeOfJsonPublic(String json) {
        return timeOfJson(json);
    }

    private static String timeOfJson(String json) {
        try { return timeOf(new JSONObject(json).optString("updatedAt", "")); }
        catch (Exception e) { return "Sin datos"; }
    }

    /** Reemplaza el USDT del robot por el de Binance en vivo, si se puede. */
    private static String withLiveUsdt(String json) {
        if (json == null) return null;
        try {
            double buy = BinanceP2P.median("BUY");
            double sell = BinanceP2P.median("SELL");
            JSONObject root = new JSONObject(json);
            JSONObject u = root.getJSONObject("rates").getJSONObject("usdt");
            double avg = (buy + sell) / 2;
            double ref = u.optDouble("value", 0);
            if (ref > 0 && (avg / ref < 0.7 || avg / ref > 1.3)) return json;
            u.put("value", avg).put("buy", buy).put("sell", sell);
            SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
            iso.setTimeZone(TimeZone.getTimeZone("UTC"));
            root.put("updatedAt", iso.format(new Date()));
            return root.toString();
        } catch (Exception e) {
            return json;
        }
    }

    private static String download(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(8000);
        c.setUseCaches(false);
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
            return sb.toString();
        } finally {
            c.disconnect();
        }
    }

    static void render(Context context, String json, String status) {
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_rates);
        NumberFormat nf = NumberFormat.getNumberInstance(new Locale("es", "VE"));
        nf.setMinimumFractionDigits(2);
        nf.setMaximumFractionDigits(2);

        if (json == null) json = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("json", null);
        if (json != null) {
            try {
                JSONObject root = new JSONObject(json);
                JSONObject rates = root.getJSONObject("rates");
                JSONObject changes = root.optJSONObject("changes");
                double usd = rates.getJSONObject("usd_bcv").getDouble("value");
                double eur = rates.getJSONObject("eur_bcv").getDouble("value");
                JSONObject u = rates.getJSONObject("usdt");
                double usdt = u.getDouble("value");
                v.setTextViewText(R.id.w_usd, nf.format(usd));
                v.setTextViewText(R.id.w_eur, nf.format(eur));
                v.setTextViewText(R.id.w_usdt, nf.format(usdt));
                setChange(v, R.id.w_usd_chg, changes, "usd_bcv", nf);
                setChange(v, R.id.w_eur_chg, changes, "eur_bcv", nf);
                setChange(v, R.id.w_usdt_chg, changes, "usdt", nf);
                v.setTextViewText(R.id.w_gap, "Brecha " + nf.format((usdt - usd) / usd * 100) + " %");
                if (u.optDouble("buy", 0) > 0 && u.optDouble("sell", 0) > 0) {
                    v.setTextViewText(R.id.w_sides, "USDT C " + nf.format(u.getDouble("buy")) + " · V " + nf.format(u.getDouble("sell")));
                } else {
                    v.setTextViewText(R.id.w_sides, "");
                }
                if (status == null) status = timeOf(root.optString("updatedAt", ""));
            } catch (Exception ignored) { }
        }
        v.setTextViewText(R.id.w_time, status != null ? status : "Sin datos");

        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        Intent open = new Intent(context, MainActivity.class);
        v.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(context, 0, open, flags));
        Intent ref = new Intent(context, RatesWidget.class).setAction(ACTION_REFRESH);
        v.setOnClickPendingIntent(R.id.w_refresh, PendingIntent.getBroadcast(context, 1, ref, flags));

        AppWidgetManager m = AppWidgetManager.getInstance(context);
        m.updateAppWidget(new ComponentName(context, RatesWidget.class), v);
        CalcWidget.render(context, status); // la calculadora usa las mismas tasas
    }

    /** "▲ 0,16 %" en verde, "▼ 0,37 %" en coral, o vacío si no hay dato. */
    private static void setChange(RemoteViews v, int id, JSONObject changes, String key, NumberFormat nf) {
        if (changes == null || changes.isNull(key)) {
            v.setTextViewText(id, "");
            return;
        }
        double c = changes.optDouble(key, 0);
        if (c > 0.004) {
            v.setTextViewText(id, "▲ " + nf.format(c) + " %");
            v.setTextColor(id, 0xFF8FE3B5);
        } else if (c < -0.004) {
            v.setTextViewText(id, "▼ " + nf.format(-c) + " %");
            v.setTextColor(id, 0xFFFFB2A0);
        } else {
            v.setTextViewText(id, "● 0,00 %");
            v.setTextColor(id, 0xFFB7CFCF);
        }
    }

    private static String timeOf(String iso) {
        try {
            SimpleDateFormat in = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
            in.setTimeZone(TimeZone.getTimeZone("UTC"));
            Date d = in.parse(iso.substring(0, 19));
            SimpleDateFormat out = new SimpleDateFormat("h:mm a", new Locale("es", "VE"));
            out.setTimeZone(TimeZone.getTimeZone("America/Caracas"));
            return out.format(d);
        } catch (Exception e) {
            return "—";
        }
    }
}
