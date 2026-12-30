package ru.pigibabay.fintech;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * 0.7.24: расписание системных напоминаний FinTech через AlarmManager.
 * JS присылает список событий [{ key, date: "YYYY-MM-DD", title, text }];
 * каждое событие ставится на 10:00 местного времени указанной даты
 * (setAndAllowWhileIdle — без разрешения на точные будильники; после
 * перезагрузки телефона расписание восстанавливается при открытии приложения).
 * 0.7.26: если сегодняшнее время 10:00 уже прошло, а уведомление за сегодня
 * ещё не показывалось — оно ставится через несколько секунд.
 */
public final class ReminderScheduler {
    private static final String PREFS = "fintech_reminders";
    private static final String KEY_KEYS = "keys";
    private static final String PREFS_SHOWN = "fintech_reminders_shown";
    private static final int HOUR = 10;
    private static final int MAX_EVENTS = 60;
    private static final long SOON_DELAY_MS = 3000L;

    private ReminderScheduler() { }

    /** Есть ли разрешение на уведомления (Android 13+ — POST_NOTIFICATIONS; иначе — настройка приложения). */
    public static boolean isPermitted(Context ctx) {
        if (ctx == null) return false;
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                if (ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) return false;
            }
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return false;
            return nm.areNotificationsEnabled();
        } catch (Exception e) {
            return false;
        }
    }

    /** Пересоздаёт расписание: отменяет прежние будильники и ставит новые из JSON. */
    public static void sync(Context ctx, String json) {
        if (ctx == null) return;
        cancelAll(ctx);
        if (json == null || json.length() == 0) return;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        JSONArray arr;
        try { arr = new JSONArray(json); } catch (Exception e) { return; }
        Set<String> keys = new HashSet<String>();
        long now = System.currentTimeMillis();
        pruneShown(ctx);
        int count = 0;
        for (int i = 0; i < arr.length() && count < MAX_EVENTS; i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o == null) continue;
            String key = o.optString("key", "");
            String date = o.optString("date", "");
            String title = o.optString("title", "");
            String text = o.optString("text", "");
            if (key.length() == 0 || date.length() == 0 || title.length() == 0) continue;
            long at = triggerAt(date);
            if (at <= now) {
                // 0.7.26: сегодняшнее событие после 10:00 — один раз, если ещё не показано.
                if (!isToday(date) || wasShown(ctx, key)) continue;
                at = now + SOON_DELAY_MS;
            }
            Intent intent = new Intent(ctx, ReminderReceiver.class);
            intent.setAction(ReminderReceiver.ACTION_REMINDER);
            intent.setData(Uri.parse("fintech://reminder/" + Uri.encode(key)));
            intent.putExtra(ReminderReceiver.EXTRA_ID, key);
            intent.putExtra(ReminderReceiver.EXTRA_DATE, date);
            intent.putExtra(ReminderReceiver.EXTRA_TITLE, title);
            intent.putExtra(ReminderReceiver.EXTRA_TEXT, text);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, key.hashCode(), intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                keys.add(key);
                count++;
            } catch (Exception ignored) { }
        }
        saveKeys(ctx, keys);
    }

    /** Отменяет все ранее поставленные напоминания FinTech. */
    public static void cancelAll(Context ctx) {
        if (ctx == null) return;
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String raw = sp.getString(KEY_KEYS, "[]");
            JSONArray arr = new JSONArray(raw);
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            for (int i = 0; i < arr.length() && am != null; i++) {
                String key = arr.optString(i, "");
                if (key.length() == 0) continue;
                Intent intent = new Intent(ctx, ReminderReceiver.class);
                intent.setAction(ReminderReceiver.ACTION_REMINDER);
                intent.setData(Uri.parse("fintech://reminder/" + Uri.encode(key)));
                PendingIntent pi = PendingIntent.getBroadcast(ctx, key.hashCode(), intent,
                        PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
                if (pi != null) {
                    am.cancel(pi);
                    pi.cancel();
                }
            }
            sp.edit().remove(KEY_KEYS).apply();
        } catch (Exception ignored) { }
    }

    private static long triggerAt(String date) {
        try {
            String[] p = date.split("-");
            if (p.length != 3) return 0;
            int y = Integer.parseInt(p[0]);
            int m = Integer.parseInt(p[1]);
            int d = Integer.parseInt(p[2]);
            Calendar c = Calendar.getInstance();
            c.set(Calendar.YEAR, y);
            c.set(Calendar.MONTH, m - 1);
            c.set(Calendar.DAY_OF_MONTH, d);
            c.set(Calendar.HOUR_OF_DAY, HOUR);
            c.set(Calendar.MINUTE, 0);
            c.set(Calendar.SECOND, 0);
            c.set(Calendar.MILLISECOND, 0);
            return c.getTimeInMillis();
        } catch (Exception e) {
            return 0;
        }
    }

    private static void saveKeys(Context ctx, Set<String> keys) {
        try {
            JSONArray arr = new JSONArray();
            for (String k : keys) arr.put(k);
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_KEYS, arr.toString()).apply();
        } catch (Exception ignored) { }
    }

    private static String todayStr() {
        Calendar c = Calendar.getInstance();
        int m = c.get(Calendar.MONTH) + 1;
        int d = c.get(Calendar.DAY_OF_MONTH);
        return c.get(Calendar.YEAR) + "-" + (m < 10 ? "0" + m : String.valueOf(m)) + "-" + (d < 10 ? "0" + d : String.valueOf(d));
    }

    private static boolean isToday(String date) {
        return date != null && date.equals(todayStr());
    }

    /** Показывалось ли уже уведомление с этим ключом (дата — в значении). */
    static boolean wasShown(Context ctx, String key) {
        try {
            return ctx.getSharedPreferences(PREFS_SHOWN, Context.MODE_PRIVATE).contains(key);
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Запомнить, что уведомление с этим ключом показано (дата — для чистки старых записей).
     * 0.7.27: пустая дата (старый будильник без EXTRA_DATE) — считаем сегодняшней.
     */
    static void markShown(Context ctx, String key, String date) {
        if (ctx == null || key == null || key.length() == 0) return;
        try {
            String d = (date == null || date.length() == 0) ? todayStr() : date;
            ctx.getSharedPreferences(PREFS_SHOWN, Context.MODE_PRIVATE).edit()
                    .putString(key, d).apply();
        } catch (Exception ignored) { }
    }

    private static void pruneShown(Context ctx) {
        try {
            android.content.SharedPreferences sp = ctx.getSharedPreferences(PREFS_SHOWN, Context.MODE_PRIVATE);
            Map<String, ?> all = sp.getAll();
            String today = todayStr();
            android.content.SharedPreferences.Editor ed = sp.edit();
            boolean any = false;
            for (Map.Entry<String, ?> e : all.entrySet()) {
                Object v = e.getValue();
                if (v instanceof String && ((String) v).compareTo(today) < 0) {
                    ed.remove(e.getKey());
                    any = true;
                }
            }
            if (any) ed.apply();
        } catch (Exception ignored) { }
    }
}
