package app.brujula;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;

/**
 * Actualiza el widget en segundo plano con JobScheduler.
 * A diferencia del broadcast del widget, un job espera a que haya internet
 * (también en reposo/Doze) y no tiene el límite de ~10 s de un BroadcastReceiver.
 */
public class WidgetJobService extends JobService {
    private static final int JOB_PERIODIC = 4712;
    private static final int JOB_NOW = 4713;

    /** ¿Hay al menos un widget de ¿Cuánto es? (tasas o calculadora) en la pantalla de inicio? */
    static boolean hasWidgets(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        for (Class<?> c : new Class<?>[]{RatesWidget.class, CalcWidget.class}) {
            int[] ids = m.getAppWidgetIds(new ComponentName(ctx, c));
            if (ids != null && ids.length > 0) return true;
        }
        return false;
    }

    /** Programa la actualización cada ~15 min (o la cancela si ya no hay widgets). */
    static void schedulePeriodic(Context ctx) {
        JobScheduler js = ctx.getSystemService(JobScheduler.class);
        if (js == null) return;
        if (!hasWidgets(ctx)) { cancelAll(ctx); return; }
        scheduleAlarm(ctx);
        if (js.getPendingJob(JOB_PERIODIC) != null) return;
        js.schedule(new JobInfo.Builder(JOB_PERIODIC, new ComponentName(ctx, WidgetJobService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60 * 1000L)
                .setPersisted(true)
                .build());
    }

    /** Pide una actualización ya (botón ⟳ o al instalar/actualizar el widget). */
    static void refreshNow(Context ctx) {
        JobScheduler js = ctx.getSystemService(JobScheduler.class);
        if (js == null) return;
        js.schedule(new JobInfo.Builder(JOB_NOW, new ComponentName(ctx, WidgetJobService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setOverrideDeadline(60 * 1000L)
                .build());
    }

    private static PendingIntent tickIntent(Context ctx) {
        Intent i = new Intent(ctx, RatesWidget.class).setAction(RatesWidget.ACTION_TICK);
        return PendingIntent.getBroadcast(ctx, 4714, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * Respaldo con AlarmManager: cada ~20 min, sin despertar el teléfono (se dispara cuando
     * la persona lo vuelve a usar). Algunas marcas frenan JobScheduler pero respetan esta alarma.
     */
    static void scheduleAlarm(Context ctx) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        if (am == null) return;
        long every = 20 * 60 * 1000L;
        am.setInexactRepeating(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + every, every, tickIntent(ctx));
    }

    static void cancelAll(Context ctx) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        if (am != null) am.cancel(tickIntent(ctx));
        JobScheduler js = ctx.getSystemService(JobScheduler.class);
        if (js == null) return;
        js.cancel(JOB_PERIODIC);
        js.cancel(JOB_NOW);
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        final Context app = getApplicationContext();
        new Thread(() -> {
            boolean ok = false;
            try { ok = RatesWidget.fetchAndRender(app); } catch (Exception ignored) { }
            // Si no se pudo descargar nada, el sistema reintenta el job más tarde.
            jobFinished(params, !ok && params.getJobId() == JOB_NOW);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }
}
