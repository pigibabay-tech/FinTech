package ru.pigibabay.fintech;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/**
 * 0.7.24: системное напоминание FinTech — показывается в день платежа/срока
 * или регулярного платежа (будильник ставит ReminderScheduler).
 */
public class ReminderReceiver extends BroadcastReceiver {
    public static final String CHANNEL_ID = "fintech_reminders";
    public static final String ACTION_REMINDER = "ru.pigibabay.fintech.action.REMINDER";
    public static final String EXTRA_ID = "id";
    public static final String EXTRA_DATE = "date";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_TEXT = "text";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String id = intent.getStringExtra(EXTRA_ID);
        String title = intent.getStringExtra(EXTRA_TITLE);
        String text = intent.getStringExtra(EXTRA_TEXT);
        if (title == null || title.length() == 0) title = "FinTech";
        if (text == null) text = "";
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        try {
            // 0.7.27: без разрешения система молча отбросит уведомление — не помечаем событие показанным.
            if (!ReminderScheduler.isPermitted(context)) return;
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Напоминания FinTech", NotificationManager.IMPORTANCE_DEFAULT);
                ch.setDescription("Платежи и сроки по долгам, регулярные платежи");
                nm.createNotificationChannel(ch);
            }
            Intent open = new Intent(context, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getActivity(context, 0, open, piFlags);
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= 26) b = new Notification.Builder(context, CHANNEL_ID);
            else b = new Notification.Builder(context);
            b.setSmallIcon(R.drawable.ic_stat_reminder)
                    .setContentTitle(title)
                    .setContentText(text)
                    .setStyle(new Notification.BigTextStyle().bigText(text))
                    .setAutoCancel(true)
                    .setContentIntent(pi);
            int notifId = id == null ? 0 : id.hashCode();
            nm.notify(notifId, b.build());
            // 0.7.26: помним, что уведомление показано, — чтобы не дублировать сегодняшнее.
            if (id != null) ReminderScheduler.markShown(context, id, intent.getStringExtra(EXTRA_DATE));
        } catch (Exception ignored) { }
    }
}
