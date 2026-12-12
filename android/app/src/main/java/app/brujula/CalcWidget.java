package app.brujula;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.text.NumberFormat;
import java.util.Locale;

/**
 * Widget calculadora: escribe un monto con el teclado del widget y lo convierte entre bolívares
 * y dólar BCV, euro BCV, USDT P2P, dólar promedio (BCV + USDT) / 2 o una tasa propia.
 * Usa las tasas que guarda RatesWidget; la tasa propia se fija desde el widget o desde la app.
 */
public class CalcWidget extends AppWidgetProvider {
    static final String ACTION_KEY = "app.brujula.CALC_KEY";
    private static final String EXTRA_KEY = "k";
    private static final String PREFS = "brujula_calc";
    private static final String RATES_PREFS = "brujula_widget";
    private static final int MAX_INT_DIGITS = 12;
    private static final int MAX_DEC_DIGITS = 2;

    static final int CUR_AVG = 3;
    static final int CUR_CUSTOM = 4;
    private static final String[] CUR_SHORT = {"$", "€", "USDT", "$", "$"};
    private static final String[] CUR_NAME = {"DÓLAR BCV", "EURO BCV", "USDT P2P", "DÓLAR PROMEDIO", "TASA PROPIA"};
    private static final int[] CHIP_IDS = {R.id.c_cur_usd, R.id.c_cur_eur, R.id.c_cur_usdt, R.id.c_cur_avg, R.id.c_cur_custom};

    /** Teclas del widget: id de la vista → código que llega en el broadcast. */
    private static final int[] KEY_IDS = {
            R.id.k0, R.id.k1, R.id.k2, R.id.k3, R.id.k4, R.id.k5, R.id.k6, R.id.k7, R.id.k8, R.id.k9,
            R.id.k00, R.id.k_comma, R.id.k_back, R.id.k_clear, R.id.k_swap,
            R.id.c_cur_usd, R.id.c_cur_eur, R.id.c_cur_usdt, R.id.c_cur_avg, R.id.c_cur_custom, R.id.c_refresh
    };
    private static final String[] KEY_CODES = {
            "0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
            "00", ",", "back", "clear", "swap",
            "cur0", "cur1", "cur2", "cur3", "cur4", "refresh"
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        render(context);
        WidgetJobService.schedulePeriodic(context);
        // El sistema llama aquí cada ~30 min aunque el ahorro de batería frene los jobs: descarga ya.
        if (RatesWidget.isStale(context)) RatesWidget.refreshDirect(context, goAsync());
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
        if (!ACTION_KEY.equals(intent.getAction())) return;
        String key = intent.getStringExtra(EXTRA_KEY);
        if (key == null) return;

        if ("refresh".equals(key)) {
            render(context, "Actualizando…");
            RatesWidget.refreshDirect(context, goAsync());
            return;
        }
        SharedPreferences sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        SharedPreferences.Editor ed = sp.edit();
        String status = null;
        switch (key) {
            case "swap":
                ed.putBoolean("fromBs", !sp.getBoolean("fromBs", false));
                break;
            case "cur0": case "cur1": case "cur2": case "cur3": case "cur4":
                ed.putInt("cur", key.charAt(3) - '0');
                break;
            case "setrate": {
                double r = parse(sp.getString("buf", ""));
                if (r > 0) {
                    ed.putString("custom", Double.toString(r)).putString("buf", "");
                    status = "Tasa guardada";
                }
                break;
            }
            default:
                ed.putString("buf", applyKey(sp.getString("buf", ""), key));
        }
        ed.apply();
        render(context, status);
        // Al usar la calculadora con tasas viejas, se actualizan en ese momento (el sistema lo permite).
        if (RatesWidget.isStale(context)) RatesWidget.refreshDirect(context, goAsync());
    }

    /** Tasa propia guardada (Bs por $), o 0 si no hay. */
    static double customRate(Context context) {
        String v = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("custom", null);
        try { return v == null ? 0 : Double.parseDouble(v); }
        catch (NumberFormatException e) { return 0; }
    }

    /** La app guarda su "tasa propia" aquí para que el widget la use (0 o menos la borra). */
    static void setCustomRate(Context context, double rate) {
        SharedPreferences.Editor ed = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        if (rate > 0) ed.putString("custom", Double.toString(rate)); else ed.remove("custom");
        ed.apply();
        render(context);
    }

    /** Aplica una tecla al monto escrito (formato "1234,5", sin separador de miles). */
    static String applyKey(String buf, String key) {
        if (buf == null) buf = "";
        switch (key) {
            case "clear":
                return "";
            case "back":
                return buf.isEmpty() ? buf : buf.substring(0, buf.length() - 1);
            case ",":
                if (buf.contains(",")) return buf;
                return buf.isEmpty() ? "0," : buf + ",";
            case "00":
                return applyKey(applyKey(buf, "0"), "0");
            default:
                if (key.length() != 1 || !Character.isDigit(key.charAt(0))) return buf;
                int comma = buf.indexOf(',');
                if (comma >= 0) {
                    if (buf.length() - comma - 1 >= MAX_DEC_DIGITS) return buf;
                    return buf + key;
                }
                if (buf.equals("0")) return key.equals("0") ? buf : key; // sin ceros a la izquierda
                if (buf.length() >= MAX_INT_DIGITS) return buf;
                return buf + key;
        }
    }

    /** "1234567,5" → 1234567.5 (0 si está vacío). */
    static double parse(String buf) {
        if (buf == null || buf.isEmpty()) return 0;
        String s = buf.replace(',', '.');
        if (s.endsWith(".")) s = s.substring(0, s.length() - 1);
        try { return s.isEmpty() ? 0 : Double.parseDouble(s); }
        catch (NumberFormatException e) { return 0; }
    }

    /** Muestra lo escrito con puntos de miles, conservando la coma y los decimales tal como se teclearon. */
    static String formatInput(String buf) {
        if (buf == null || buf.isEmpty()) return "0";
        int comma = buf.indexOf(',');
        String ip = comma >= 0 ? buf.substring(0, comma) : buf;
        String dp = comma >= 0 ? buf.substring(comma) : "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < ip.length(); i++) {
            if (i > 0 && (ip.length() - i) % 3 == 0) sb.append('.');
            sb.append(ip.charAt(i));
        }
        return (sb.length() == 0 ? "0" : sb.toString()) + dp;
    }

    static void render(Context context) {
        render(context, null);
    }

    static void render(Context context, String status) {
        AppWidgetManager m = AppWidgetManager.getInstance(context);
        ComponentName cn = new ComponentName(context, CalcWidget.class);
        int[] ids = m.getAppWidgetIds(cn);
        if (ids == null || ids.length == 0) return;

        SharedPreferences sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String buf = sp.getString("buf", "");
        int cur = Math.max(0, Math.min(CUR_CUSTOM, sp.getInt("cur", 0)));
        boolean fromBs = sp.getBoolean("fromBs", false);

        NumberFormat nf = NumberFormat.getNumberInstance(new Locale("es", "VE"));
        nf.setMinimumFractionDigits(2);
        nf.setMaximumFractionDigits(2);

        double rate = 0;
        String time = null;
        String json = context.getSharedPreferences(RATES_PREFS, Context.MODE_PRIVATE).getString("json", null);
        if (json != null) {
            try {
                JSONObject rates = new JSONObject(json).getJSONObject("rates");
                double usd = rates.getJSONObject("usd_bcv").getDouble("value");
                double eur = rates.getJSONObject("eur_bcv").getDouble("value");
                double usdt = rates.getJSONObject("usdt").getDouble("value");
                double[] byCur = {usd, eur, usdt, (usd + usdt) / 2, 0};
                rate = byCur[cur];
                time = RatesWidget.timeOfJsonPublic(json);
            } catch (Exception ignored) { }
        }
        if (cur == CUR_CUSTOM) rate = customRate(context);

        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_calc);

        for (int i = 0; i < CHIP_IDS.length; i++) {
            boolean on = i == cur;
            v.setInt(CHIP_IDS[i], "setBackgroundResource", on ? R.drawable.widget_chip_on : R.drawable.widget_chip);
            v.setTextColor(CHIP_IDS[i], on ? 0xFF0E3B43 : 0xFFF7F2E8);
        }

        String from = fromBs ? "Bs" : CUR_SHORT[cur];
        String to = fromBs ? CUR_SHORT[cur] : "Bs";
        v.setTextViewText(R.id.c_dir, fromBs ? "BOLÍVARES → " + CUR_NAME[cur] : CUR_NAME[cur] + " → BOLÍVARES");
        v.setTextViewText(R.id.c_from_cur, from);
        v.setTextViewText(R.id.c_input, formatInput(buf));
        v.setTextViewText(R.id.c_to_cur, to);

        String rateText;
        if (rate > 0) {
            double amount = parse(buf);
            double result = fromBs ? amount / rate : amount * rate;
            v.setTextViewText(R.id.c_result, nf.format(result));
            rateText = "1 " + CUR_SHORT[cur] + " = " + nf.format(rate) + " Bs";
        } else {
            v.setTextViewText(R.id.c_result, "—");
            rateText = cur == CUR_CUSTOM ? "Escribe tu tasa y toca Fijar" : "Sin tasas aún";
        }
        if (cur == CUR_CUSTOM) {
            if (rate > 0) rateText += " · Fijar cambia la tasa";
        } else if (time != null) {
            rateText += " · " + time;
        }
        if (status != null) rateText = status;
        v.setTextViewText(R.id.c_rate, rateText);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        for (int i = 0; i < KEY_IDS.length; i++) {
            Intent k = new Intent(context, CalcWidget.class)
                    .setAction(ACTION_KEY)
                    .setData(Uri.parse("brujula://calc/" + KEY_CODES[i])) // hace único cada PendingIntent
                    .putExtra(EXTRA_KEY, KEY_CODES[i]);
            v.setOnClickPendingIntent(KEY_IDS[i], PendingIntent.getBroadcast(context, 200 + i, k, flags));
        }
        // Tecla de abajo a la derecha: "Fijar" con tasa propia (guarda lo escrito como tasa), si no "Abrir".
        if (cur == CUR_CUSTOM) {
            v.setTextViewText(R.id.c_open, "Fijar");
            Intent set = new Intent(context, CalcWidget.class).setAction(ACTION_KEY)
                    .setData(Uri.parse("brujula://calc/setrate")).putExtra(EXTRA_KEY, "setrate");
            v.setOnClickPendingIntent(R.id.c_open, PendingIntent.getBroadcast(context, 198, set, flags));
        } else {
            v.setTextViewText(R.id.c_open, "Abrir");
            Intent open = new Intent(context, MainActivity.class);
            v.setOnClickPendingIntent(R.id.c_open, PendingIntent.getActivity(context, 199, open, flags));
        }

        m.updateAppWidget(cn, v);
    }
}
