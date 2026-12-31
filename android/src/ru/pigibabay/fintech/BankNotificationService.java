package ru.pigibabay.fintech;

import android.app.Notification;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * FinTech: локальный сбор уведомлений банковских приложений (0.7.3+).
 * Работает только после того, как пользователь сам включит FinTech в
 * «Настройки → Доступ к уведомлениям». Сохраняет в SharedPreferences только
 * уведомления с признаками операции и суммой в рублях, ничего никуда не
 * отправляет. Разбор суммы и подтверждение — в приложении (JS).
 */
public class BankNotificationService extends NotificationListenerService {
    public static final String PREFS = "fintech_bank_notes";
    public static final String KEY = "notes";
    /** 0.7.63: локальный сигнал приложению (только внутри пакета), что сохранено новое уведомление банка. */
    public static final String ACTION_NEW_NOTE = "ru.pigibabay.fintech.action.BANK_NOTE";
    public static final String KEY_CONNECTED_AT = "connectedAt";
    public static final String KEY_LAST_POST_AT = "lastPostAt";
    public static final String KEY_LAST_SAVE_AT = "lastSaveAt";
    public static final String KEY_SEEN = "seen";
    public static final String KEY_MATCHED = "matched";
    public static final String KEY_SAVED = "saved";
    /** 0.7.54: свои банковские приложения — имена пакетов через запятую. */
    public static final String KEY_EXTRA_PKGS = "extraPkgs";
    static final int MAX_NOTES = 100;

    private static final Pattern OP_RE = Pattern.compile(
            "(покупк|оплат|оплач|списан|списал|снят|плат[её]ж|расход|перев|перечисл|отправ|потрат|потрач|трат|зачисл|поступ|пополнен|получен|пришл|прислал|возврат|кэшбэк|кешбэк|начислен|процент|доход|операц)"
    );
    private static final Pattern CUR_RE = Pattern.compile("(₽|руб|rub|rur|р\\.)");
    /** Мессенджеры, почта, соцсети и платёжные приложения (Mir Pay, СБПэй) — не банковские уведомления. */
    private static final Pattern NON_BANK_PKG_RE = Pattern.compile(
            "(telegram|whatsapp|viber|thoughtcrime|discord|slack|messaging|mms|sms|oneme|vkontakte|vk\\.|instagram|facebook|tiktok|youtube|snapchat|wechat|android\\.gm|outlook|yandex\\.mail|mail\\.ru|nspk|mirpay|sbpay)"
    );
    /** Банковские приложения: в имени пакета есть «bank» или название банка. */
    private static final Pattern BANK_PKG_RE = Pattern.compile(
            "(bank|sber|tinkoff|tbank|idamob|alfa|vtb|gazprom|raiff|sovcom|halva|ozon|pochta|otkritie|openbank|rosbank|homecredit|home_credit|uralsib|akbars|ak_bars|tochka|mtsbank|psbank|promsvyaz|rencredit|renessans|russianstandard|yandex|citi|unicredit|mkb|zenit|fintech)"
    );
    /** Название банка в заголовке уведомления (заголовок — приложение/отправитель). */
    private static final Pattern BANK_TITLE_RE = Pattern.compile(
            "(банк|сбер|тинькофф|т-банк|тбанк|альфа|втб|газпром|райффайзен|райфайзен|совком|халва|halva|хоум ?кредит|открытие|росбанк|почта|озон|уралсиб|ак ?барс|точка|мтс|псб|промсвязь|ренессанс|русский стандарт|юникредит|ситибанк)"
    );
    /** Упоминание банка в тексте — только конкретные названия, без общих слов «счёт», «карта». */
    private static final Pattern BANK_TEXT_RE = Pattern.compile(
            "(сбербанк|сбер|тинькофф|т-банк|тбанк|альфа-банк|втб|газпромбанк|райффайзен|райфайзен|совкомбанк|хоум ?кредит|росбанк|открытие|почта ?банк|уралсиб|ак ?барс|мтс банк|псб|промсвязьбанк|озон банк|юникредит|ситибанк)"
    );

    /** 0.7.54: допустимое имя пакета (как в JS validBankPackage), без дублей, не больше 50, через запятую. */
    public static String sanitizeExtraPkgs(String csv) {
        if (csv == null) return "";
        java.util.LinkedHashSet<String> seen = new java.util.LinkedHashSet<String>();
        String[] parts = csv.split(",");
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < parts.length && seen.size() < 50; i++) {
            String p = parts[i].trim().toLowerCase(Locale.ROOT);
            if (p.length() == 0 || p.length() > 100) continue;
            if (!p.matches("[a-z][a-z0-9_]*(\\.[a-z0-9_]+)+")) continue;
            if (!seen.add(p)) continue;
            if (sb.length() > 0) sb.append(',');
            sb.append(p);
        }
        return sb.toString();
    }

    /** 0.7.54: сохранить список своих банковских приложений. */
    public static boolean setExtraPkgs(Context ctx, String csv) {
        if (ctx == null) return false;
        synchronized (BankNotificationService.class) {
            try {
                SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                return sp.edit().putString(KEY_EXTRA_PKGS, sanitizeExtraPkgs(csv)).commit();
            } catch (Exception ignored) {
                return false;
            }
        }
    }

    public static String getExtraPkgs(Context ctx) {
        if (ctx == null) return "";
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            return sp.getString(KEY_EXTRA_PKGS, "");
        } catch (Exception ignored) {
            return "";
        }
    }

    /** 0.7.48–0.7.52: очистить сохранённые уведомления; true — только если запись на диск прошла (commit). */
    public static boolean clearNotes(Context ctx) {
        if (ctx == null) return false;
        synchronized (BankNotificationService.class) {
            try {
                SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                return sp.edit().putString(KEY, "[]").commit();
            } catch (Exception ignored) {
                return false;
            }
        }
    }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        try {
            SharedPreferences sp = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            sp.edit().putLong(KEY_CONNECTED_AT, System.currentTimeMillis()).apply();
        } catch (Exception ignored) {
        }
        // Уведомления, уже висящие в шторке (например, покупка была до выдачи доступа).
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active != null) {
                for (int i = 0; i < active.length; i++) {
                    try {
                        handle(active[i], false);
                    } catch (Exception ignored) {
                    }
                }
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onListenerDisconnected() {
        super.onListenerDisconnected();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                requestRebind(new ComponentName(this, BankNotificationService.class));
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            handle(sbn, true);
        } catch (Exception ignored) {
            // Сбой разбора одного уведомления не должен ронять сервис
        }
    }

    private void handle(StatusBarNotification sbn, boolean live) {
        if (sbn == null || sbn.getNotification() == null) return;
        String pkg = sbn.getPackageName();
        if (pkg == null || pkg.length() == 0 || pkg.equals(getPackageName())) return;
        String pkgLow = pkg.toLowerCase(Locale.ROOT);
        // 0.7.54: свои банковские приложения из настроек — раньше фильтра мессенджеров/платёжных.
        boolean extra = false;
        try {
            String extraCsv = getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_EXTRA_PKGS, "");
            if (extraCsv != null && extraCsv.length() > 0) {
                String[] parts = extraCsv.split(",");
                for (int i = 0; i < parts.length; i++) {
                    if (parts[i].trim().equals(pkgLow)) { extra = true; break; }
                }
            }
        } catch (Exception ignored) {
        }
        if (!extra && NON_BANK_PKG_RE.matcher(pkgLow).find()) return;
        Bundle extras = sbn.getNotification().extras;
        if (extras == null) return;
        String title = clean(extras.getCharSequence(Notification.EXTRA_TITLE));
        String text = extractText(extras);
        if (title.length() == 0 && text.length() == 0) return;
        String titleLow = title.toLowerCase(Locale.ROOT);
        String combined = (title + " " + text).toLowerCase(Locale.ROOT);
        boolean op = OP_RE.matcher(combined).find();
        boolean cur = CUR_RE.matcher(combined).find();
        boolean bank = extra
                || BANK_PKG_RE.matcher(pkgLow).find()
                || BANK_TITLE_RE.matcher(titleLow).find()
                || BANK_TEXT_RE.matcher(combined).find();

        long now = System.currentTimeMillis();
        long ts = sbn.getPostTime() > 0 ? sbn.getPostTime() : now;
        String id = "nt-" + Integer.toHexString((pkg + "|" + ts + "|" + title + "|" + text).hashCode());

        synchronized (BankNotificationService.class) {
            try {
                SharedPreferences sp = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                SharedPreferences.Editor seenEd = sp.edit();
                if (live) seenEd.putLong(KEY_SEEN, sp.getLong(KEY_SEEN, 0L) + 1L);
                seenEd.putLong(KEY_LAST_POST_AT, now).apply();
                if (!op || !cur || !bank) return;
                sp.edit().putLong(KEY_MATCHED, sp.getLong(KEY_MATCHED, 0L) + 1L).apply();

                String curJson = sp.getString(KEY, "[]");
                JSONArray arr;
                try {
                    arr = new JSONArray(curJson);
                } catch (Exception e) {
                    arr = new JSONArray();
                }
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o != null && id.equals(o.optString("id"))) return;
                }
                JSONObject o = new JSONObject();
                o.put("id", id);
                o.put("title", title);
                o.put("text", text);
                o.put("ts", ts);
                o.put("pkg", pkg);
                arr.put(o);
                while (arr.length() > MAX_NOTES) arr.remove(0);
                sp.edit()
                        .putString(KEY, arr.toString())
                        .putLong(KEY_SAVED, sp.getLong(KEY_SAVED, 0L) + 1L)
                        .putLong(KEY_LAST_SAVE_AT, now)
                        .apply();
                notifyApp();
            } catch (Exception ignored) {
            }
        }
    }

    /** 0.7.63: сообщить открытому приложению о новом уведомлении банка (без разрешений, внутри пакета). */
    private void notifyApp() {
        try {
            Intent i = new Intent(ACTION_NEW_NOTE);
            i.setPackage(getPackageName());
            sendBroadcast(i);
        } catch (Exception ignored) {
        }
    }

    /** Текст уведомления: обычный, большой, строки InboxStyle (берём самый длинный). */
    private static String extractText(Bundle extras) {
        String text = clean(extras.getCharSequence(Notification.EXTRA_TEXT));
        String big = clean(extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
        if (big.length() > text.length()) text = big;
        try {
            CharSequence[] lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            if (lines != null && lines.length > 0) {
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < lines.length; i++) {
                    String s = clean(lines[i]);
                    if (s.length() == 0) continue;
                    if (sb.length() > 0) sb.append(' ');
                    sb.append(s);
                    if (sb.length() >= 500) break;
                }
                String joined = clean(sb.toString());
                if (joined.length() > text.length()) text = joined;
            }
        } catch (Exception ignored) {
        }
        if (text.length() == 0) {
            String sub = clean(extras.getCharSequence(Notification.EXTRA_SUB_TEXT));
            if (sub.length() > 0) text = sub;
        }
        return text.length() > 500 ? text.substring(0, 500) : text;
    }

    private static String clean(CharSequence cs) {
        if (cs == null) return "";
        String s = cs.toString().replace('\r', ' ').replace('\n', ' ').replace('\t', ' ');
        s = s.replaceAll("\\s+", " ").trim();
        return s.length() > 500 ? s.substring(0, 500) : s;
    }
}
