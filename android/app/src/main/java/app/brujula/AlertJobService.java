package app.brujula;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Revisa en segundo plano (cada ~15 min) las alertas de tasas y si el BCV publicó tasa nueva. */
public class AlertJobService extends JobService {
    static final String PREFS = "brujula_alerts";
    private static final int JOB_ID = 4711;
    private static final String DATA_URL = MainActivity.HOME + "data/latest.json";

    /** Programa o cancela la revisión según haya alertas activas o aviso BCV encendido. */
    static void reschedule(Context ctx) {
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        if (!hasWork(ctx)) { js.cancel(JOB_ID); return; }
        for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == JOB_ID) return;
        JobInfo info = new JobInfo.Builder(JOB_ID, new ComponentName(ctx, AlertJobService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60 * 1000L)
                .setPersisted(true)
                .build();
        js.schedule(info);
    }

    private static boolean hasWork(Context ctx) {
        try {
            JSONObject p = new JSONObject(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("payload", "{}"));
            if (p.optBoolean("bcvNotify", false)) return true;
            JSONArray alerts = p.optJSONArray("alerts");
            if (alerts == null) return false;
            JSONObject fired = new JSONObject(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("fired", "{}"));
            for (int i = 0; i < alerts.length(); i++) {
                JSONObject a = alerts.getJSONObject(i);
                if (a.isNull("fired") && !fired.has(a.optString("id"))) return true;
            }
        } catch (Exception ignored) { }
        return false;
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            try { check(getApplicationContext()); } catch (Exception ignored) { }
            jobFinished(params, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }

    static void check(Context ctx) throws Exception {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONObject payload = new JSONObject(sp.getString("payload", "{}"));
        JSONObject fired = new JSONObject(sp.getString("fired", "{}"));
        JSONObject latest = new JSONObject(download(DATA_URL + "?t=" + System.currentTimeMillis()));
        JSONObject rates = latest.getJSONObject("rates");
        double usd = rates.getJSONObject("usd_bcv").getDouble("value");
        double eur = rates.getJSONObject("eur_bcv").getDouble("value");
        double usdt = rates.getJSONObject("usdt").getDouble("value");
        try {
            double live = (BinanceP2P.median("BUY") + BinanceP2P.median("SELL")) / 2;
            if (live / usdt > 0.7 && live / usdt < 1.3) usdt = live;
        } catch (Exception ignored) { }

        NumberFormat nf = NumberFormat.getNumberInstance(new Locale("es", "VE"));
        nf.setMinimumFractionDigits(2);
        nf.setMaximumFractionDigits(2);
        String now = iso(new Date());

        JSONArray alerts = payload.optJSONArray("alerts");
        if (alerts != null) {
            for (int i = 0; i < alerts.length(); i++) {
                JSONObject a = alerts.getJSONObject(i);
                String id = a.optString("id");
                if (!a.isNull("fired") || fired.has(id)) continue;
                String series = a.optString("series");
                double v = "usd_bcv".equals(series) ? usd : "eur_bcv".equals(series) ? eur : usdt;
                boolean above = "above".equals(a.optString("dir"));
                double target = a.optDouble("value", 0);
                if (v > 0 && target > 0 && (above ? v >= target : v <= target)) {
                    String name = "usd_bcv".equals(series) ? "Dólar BCV" : "eur_bcv".equals(series) ? "Euro BCV" : "USDT P2P";
                    Notifier.show(ctx, name + (above ? " subió" : " bajó") + " a " + nf.format(v) + " Bs",
                            "Tu alerta: " + (above ? "más de " : "menos de ") + nf.format(target) + " Bs", id.hashCode());
                    fired.put(id, now);
                }
            }
        }

        if (payload.optBoolean("bcvNotify", false)) {
            JSONObject next = latest.optJSONObject("bcvNext");
            String date = next != null ? next.optString("date", null) : rates.getJSONObject("usd_bcv").optString("date", null);
            double value = next != null ? next.optDouble("usd", usd) : usd;
            String last = sp.getString("lastBcvDate", null);
            if (date != null && (last == null || date.compareTo(last) > 0)) {
                if (last != null) {
                    String[] p = date.split("-");
                    Notifier.show(ctx, "El BCV publicó la tasa del " + p[2] + "/" + p[1],
                            "Dólar: " + nf.format(value) + " Bs", 9001);
                }
                sp.edit().putString("lastBcvDate", date).apply();
            }
        }
        sp.edit().putString("fired", fired.toString()).apply();
        if (!hasWork(ctx)) reschedule(ctx);
    }

    private static String iso(Date d) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(d);
    }

    private static String download(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(10000);
        c.setUseCaches(false);
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
            return sb.toString();
        } finally {
            c.disconnect();
        }
    }
}
