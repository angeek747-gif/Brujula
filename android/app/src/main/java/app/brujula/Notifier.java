package app.brujula;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

/** Notificaciones de ¿Cuánto es? (alertas de tasas y nueva tasa BCV). */
final class Notifier {
    static final String CHANNEL = "alertas";

    private Notifier() { }

    static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = ctx.getSystemService(NotificationManager.class);
            if (nm != null && nm.getNotificationChannel(CHANNEL) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, ctx.getString(R.string.channel_alerts),
                        NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription(ctx.getString(R.string.channel_alerts_desc));
                nm.createNotificationChannel(ch);
            }
        }
    }

    static void show(Context ctx, String title, String body, int id) {
        if (Build.VERSION.SDK_INT >= 33
                && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        ensureChannel(ctx);
        Intent open = new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, CHANNEL) : legacy(ctx);
        b.setSmallIcon(R.drawable.ic_stat_brujula)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setColor(0xFFFF6B4A)
                .setAutoCancel(true)
                .setContentIntent(pi);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(id, b.build());
    }

    @SuppressWarnings("deprecation")
    private static Notification.Builder legacy(Context ctx) {
        return new Notification.Builder(ctx).setPriority(Notification.PRIORITY_HIGH);
    }
}
