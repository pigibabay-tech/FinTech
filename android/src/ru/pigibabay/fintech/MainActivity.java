package ru.pigibabay.fintech;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;

/**
 * FinTech для Android — минимальная обёртка WebView вокруг локальных веб-файлов
 * (assets/web). Данные хранятся в localStorage WebView на устройстве.
 * Мост: FinTechAndroid.saveFile(name, mime, text) — нативный диалог сохранения
 * (ACTION_CREATE_DOCUMENT); FinTechAndroid.fetchRates(requestId) — запрос
 * курсов ЦБ РФ (https://www.cbr.ru/scripts/XML_daily.asp) напрямую из нативной
 * части, результат — window.__finRatesCb(id, ok, xml); импорт файлов — штатный
 * <input type=file> через onShowFileChooser.
 */
public class MainActivity extends Activity {
    private static final int REQ_FILE = 1001;
    private static final int REQ_SAVE = 1002;
    private static final int REQ_AUTO_BACKUP = 1003;
    private static final String AUTO_PREFS = "fintech_auto_backup";
    private static final String KEY_AUTO_URI = "uri";
    private static final String KEY_AUTO_NAME = "name";

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private String pendingSaveText;
    private String pendingSaveName;
    private String pendingShared = "";
    private String pendingNewType = null;
    private static final int SHARED_MAX_BYTES = 2 * 1024 * 1024;
    private volatile boolean updateBusy = false; // 0.7.16: скачивание обновления

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#0b1020"));
        getWindow().setNavigationBarColor(Color.parseColor("#0b1020"));

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0b1020"));

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setTextZoom(100);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                flushPendingNewOperation();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            // 0.7.17: системные подтверждения window.confirm/alert в WebView (удаление, «Простить долг» и др.).
            @Override
            public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
                try {
                    new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface d, int which) { result.confirm(); }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override public void onCancel(DialogInterface d) { result.confirm(); }
                        })
                        .show();
                } catch (Exception e) { result.confirm(); }
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                try {
                    new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface d, int which) { result.confirm(); }
                        })
                        .setNegativeButton(android.R.string.cancel, new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface d, int which) { result.cancel(); }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override public void onCancel(DialogInterface d) { result.cancel(); }
                        })
                        .show();
                } catch (Exception e) { result.cancel(); }
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try {
                    startActivityForResult(Intent.createChooser(i, "Выберите файл"), REQ_FILE);
                } catch (Exception e) {
                    fileCallback = null;
                    callback.onReceiveValue(null);
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "FinTechAndroid");
        handleShareIntent(getIntent());
        handleNewOperationIntent(getIntent());

        setContentView(web);
        if (savedInstanceState == null) web.loadUrl("file:///android_asset/web/index.html");
        else web.restoreState(savedInstanceState);
    }

    // «Поделиться в FinTech» (0.7.3): текст или CSV-файл из другого приложения
    private void handleShareIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_SEND.equals(action)) {
            Object streamObj = null;
            try { streamObj = intent.getParcelableExtra(Intent.EXTRA_STREAM); } catch (Exception e) { streamObj = null; }
            if (streamObj instanceof Uri) {
                pendingShared = readSharedUri((Uri) streamObj, intent.getStringExtra(Intent.EXTRA_SUBJECT));
                return;
            }
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (text != null && text.length() > 0) {
                pendingShared = sharedJson("text", "", intent.getStringExtra(Intent.EXTRA_SUBJECT), text.toString());
            }
        } else if (Intent.ACTION_VIEW.equals(action)) {
            Uri data = intent.getData();
            if (data != null) pendingShared = readSharedUri(data, "");
        }
    }

    /** Виджет Android: нажата кнопка «+» (доход) или «−» (расход). */
    private void handleNewOperationIntent(Intent intent) {
        if (intent == null) return;
        if (!FinTechWidgetProvider.ACTION_NEW.equals(intent.getAction())) return;
        String type = intent.getStringExtra(FinTechWidgetProvider.EXTRA_TYPE);
        pendingNewType = "income".equals(type) ? "income" : "expense";
        try { intent.setAction(Intent.ACTION_MAIN); } catch (Exception ignored) { }
    }

    private void flushPendingNewOperation() {
        if (pendingNewType == null || web == null) return;
        final String type = pendingNewType;
        pendingNewType = null;
        final String js = "window.__finTechNew && window.__finTechNew(" + jsString(type) + ")";
        web.post(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript(js, null);
            }
        });
    }

    private static String sharedJson(String kind, String name, String title, String text) {
        try {
            JSONObject o = new JSONObject();
            o.put("kind", kind);
            if (name != null && name.length() > 0) o.put("name", name);
            if (title != null && title.length() > 0) o.put("title", title);
            o.put("text", text == null ? "" : text);
            return o.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static String sharedError(String name, String code) {
        try {
            JSONObject o = new JSONObject();
            o.put("kind", "error");
            if (name != null && name.length() > 0) o.put("name", name);
            o.put("error", code);
            return o.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private String readSharedUri(Uri uri, String title) {
        String name = "";
        try {
            Cursor c = getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
            if (c != null) {
                try {
                    if (c.moveToFirst()) {
                        int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                        if (idx >= 0) name = c.getString(idx);
                    }
                } finally { c.close(); }
            }
        } catch (Exception ignored) { }
        if (name == null || name.length() == 0) {
            String last = uri.getLastPathSegment();
            name = last != null ? last : "shared.txt";
        }
        try {
            InputStream is = getContentResolver().openInputStream(uri);
            if (is == null) return sharedError(name, "read");
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            int total = 0;
            try {
                while ((n = is.read(buf)) > 0) {
                    total += n;
                    if (total > SHARED_MAX_BYTES) return sharedError(name, "too_large");
                    bos.write(buf, 0, n);
                }
            } finally { is.close(); }
            String text = decodeSharedText(bos.toByteArray());
            return sharedJson("file", name, title, text);
        } catch (Exception e) {
            return sharedError(name, "read");
        }
    }

    private static String decodeSharedText(byte[] bytes) {
        try {
            CharsetDecoder dec = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT);
            String s = dec.decode(ByteBuffer.wrap(bytes)).toString();
            if (s.length() > 0 && s.charAt(0) == '\uFEFF') s = s.substring(1);
            return s;
        } catch (Exception e) {
            try {
                String s = Charset.forName("windows-1251").decode(ByteBuffer.wrap(bytes)).toString();
                if (s.length() > 0 && s.charAt(0) == '\uFEFF') s = s.substring(1);
                return s;
            } catch (Exception e2) {
                return "";
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
        handleNewOperationIntent(intent);
        flushPendingNewOperation();
        if (web != null) web.evaluateJavascript("window.__finTechShared && window.__finTechShared()", null);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.evaluateJavascript("window.__finTechResume && window.__finTechResume()", null);
    }

    class Bridge {
        @JavascriptInterface
        public void saveFile(final String name, final String mime, final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    pendingSaveText = text;
                    pendingSaveName = name;
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType(mime == null || mime.length() == 0 ? "application/octet-stream" : mime);
                    if (name != null && name.length() > 0) i.putExtra(Intent.EXTRA_TITLE, name);
                    try {
                        startActivityForResult(i, REQ_SAVE);
                    } catch (Exception e) {
                        notifyJs(false);
                    }
                }
            });
        }

        @JavascriptInterface
        public String takeShared() {
            String s = pendingShared;
            pendingShared = "";
            return s == null ? "" : s;
        }

        @JavascriptInterface
        public boolean notificationsGranted() {
            try {
                String flat = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
                if (flat == null) return false;
                return flat.contains(getPackageName() + "/" + BankNotificationService.class.getName())
                        || (flat.contains(getPackageName() + "/") && flat.contains("BankNotificationService"));
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
                    } catch (Exception e) {
                        try { startActivity(new Intent(Settings.ACTION_SETTINGS)); } catch (Exception ignored) { }
                    }
                }
            });
        }

        @JavascriptInterface
        public void openAppSettings() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        i.setData(Uri.parse("package:" + getPackageName()));
                        startActivity(i);
                    } catch (Exception e) {
                        try { startActivity(new Intent(Settings.ACTION_SETTINGS)); } catch (Exception ignored) { }
                    }
                }
            });
        }

        @JavascriptInterface
        public String takeBankNotifications() {
            try {
                SharedPreferences sp = getSharedPreferences(BankNotificationService.PREFS, MODE_PRIVATE);
                return sp.getString(BankNotificationService.KEY, "[]");
            } catch (Exception e) {
                return "[]";
            }
        }

        @JavascriptInterface
        public void chooseAutoBackupFile() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("application/json");
                    i.putExtra(Intent.EXTRA_TITLE, "fintech-backup.json");
                    try {
                        startActivityForResult(i, REQ_AUTO_BACKUP);
                    } catch (Exception e) {
                        notifyAutoBackupChosen(false, "");
                    }
                }
            });
        }

        @JavascriptInterface
        public String autoBackupInfo() {
            try {
                SharedPreferences sp = getSharedPreferences(AUTO_PREFS, MODE_PRIVATE);
                String uriStr = sp.getString(KEY_AUTO_URI, "");
                String name = sp.getString(KEY_AUTO_NAME, "");
                boolean enabled = false;
                if (uriStr != null && uriStr.length() > 0) {
                    Uri uri = Uri.parse(uriStr);
                    for (android.content.UriPermission p : getContentResolver().getPersistedUriPermissions()) {
                        if (p.getUri().equals(uri) && p.isWritePermission()) { enabled = true; break; }
                    }
                }
                JSONObject o = new JSONObject();
                o.put("enabled", enabled);
                o.put("name", name == null ? "" : name);
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public String writeAutoBackup(String text) {
            OutputStream os = null;
            try {
                SharedPreferences sp = getSharedPreferences(AUTO_PREFS, MODE_PRIVATE);
                String uriStr = sp.getString(KEY_AUTO_URI, "");
                if (uriStr == null || uriStr.length() == 0) return "Файл не выбран";
                Uri uri = Uri.parse(uriStr);
                os = getContentResolver().openOutputStream(uri, "wt");
                if (os == null) return "Не удалось открыть файл";
                os.write((text == null ? "" : text).getBytes(StandardCharsets.UTF_8));
                os.flush();
                return "ok";
            } catch (Exception e) {
                String m = e.getMessage();
                return m != null && m.length() > 0 ? m : "Ошибка записи";
            } finally {
                if (os != null) { try { os.close(); } catch (Exception ignored) { } }
            }
        }

        @JavascriptInterface
        public void clearAutoBackup() {
            try {
                SharedPreferences sp = getSharedPreferences(AUTO_PREFS, MODE_PRIVATE);
                String uriStr = sp.getString(KEY_AUTO_URI, "");
                if (uriStr != null && uriStr.length() > 0) {
                    try {
                        Uri uri = Uri.parse(uriStr);
                        for (android.content.UriPermission p : getContentResolver().getPersistedUriPermissions()) {
                            if (!p.getUri().equals(uri)) continue;
                            int mode = 0;
                            if (p.isReadPermission()) mode |= Intent.FLAG_GRANT_READ_URI_PERMISSION;
                            if (p.isWritePermission()) mode |= Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
                            if (mode != 0) getContentResolver().releasePersistableUriPermission(uri, mode);
                            break;
                        }
                    } catch (Exception ignored) { }
                }
                sp.edit().clear().apply();
            } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public String bankNotificationsInfo() {
            try {
                SharedPreferences sp = getSharedPreferences(BankNotificationService.PREFS, MODE_PRIVATE);
                JSONObject o = new JSONObject();
                o.put("granted", notificationsGranted());
                o.put("connectedAt", sp.getLong(BankNotificationService.KEY_CONNECTED_AT, 0L));
                o.put("lastPostAt", sp.getLong(BankNotificationService.KEY_LAST_POST_AT, 0L));
                o.put("lastSaveAt", sp.getLong(BankNotificationService.KEY_LAST_SAVE_AT, 0L));
                o.put("seen", sp.getLong(BankNotificationService.KEY_SEEN, 0L));
                o.put("matched", sp.getLong(BankNotificationService.KEY_MATCHED, 0L));
                o.put("saved", sp.getLong(BankNotificationService.KEY_SAVED, 0L));
                try {
                    o.put("notes", new JSONArray(sp.getString(BankNotificationService.KEY, "[]")).length());
                } catch (Exception e) {
                    o.put("notes", 0);
                }
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        // 0.7.16: обновление приложения — скачать APK релиза, проверить SHA-256 и открыть установщик.
        @JavascriptInterface
        public void downloadUpdate(final String url, final String sha256) {
            if (updateBusy) { notifyUpdateJs(false, "error", "download"); return; }
            updateBusy = true;
            new Thread(new Runnable() {
                @Override
                public void run() {
                    String code = downloadUpdateFile(url, sha256);
                    updateBusy = false;
                    if (code != null) {
                        notifyUpdateJs(false, "error", code);
                        return;
                    }
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() { tryInstallUpdate(); }
                    });
                }
            }).start();
        }

        @JavascriptInterface
        public void installUpdate() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() { tryInstallUpdate(); }
            });
        }

        @JavascriptInterface
        public void fetchRates(final String requestId) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    boolean ok = false;
                    String data = "";
                    String error = "";
                    HttpURLConnection conn = null;
                    try {
                        URL url = new URL("https://www.cbr.ru/scripts/XML_daily.asp");
                        conn = (HttpURLConnection) url.openConnection();
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(15000);
                        conn.setRequestMethod("GET");
                        conn.setRequestProperty("User-Agent", "FinTech/Android");
                        int code = conn.getResponseCode();
                        if (code == 200) {
                            StringBuilder sb = new StringBuilder();
                            BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "windows-1251"));
                            String line;
                            while ((line = br.readLine()) != null) sb.append(line).append('\n');
                            br.close();
                            data = sb.toString();
                            ok = data.length() > 0;
                            if (!ok) error = "empty";
                        } else {
                            error = "http-" + code;
                        }
                    } catch (Exception e) {
                        error = e.getMessage() != null ? e.getMessage() : "error";
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                    notifyRatesJs(requestId, ok, data, error);
                }
            }).start();
        }
    }

    private void notifyRatesJs(final String requestId, final boolean ok, final String data, final String error) {
        final String js = "window.__finRatesCb && window.__finRatesCb(" + jsString(requestId) + "," +
            (ok ? "true" : "false") + "," + jsString(ok ? data : error) + ")";
        web.post(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript(js, null);
            }
        });
    }

    private static String jsString(String s) {
        if (s == null) return "''";
        StringBuilder sb = new StringBuilder("'");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\' || c == '\'') sb.append('\\').append(c);
            else if (c == '\n') sb.append("\\n");
            else if (c == '\r') sb.append("\\r");
            else if (c == '\u2028') sb.append("\\u2028");
            else if (c == '\u2029') sb.append("\\u2029");
            else sb.append(c);
        }
        return sb.append("'").toString();
    }

    // ---- Обновление приложения (0.7.16) ----

    /** Скачивает APK обновления и сверяет SHA-256; null — успех, иначе код ошибки. */
    private String downloadUpdateFile(String url, String sha256) {
        String expected = sha256 == null ? "" : sha256.trim().toUpperCase();
        if (expected.length() != 64) return "no-sha";
        if (url == null || !url.startsWith("https://github.com/pigibabay-tech/FinTech/releases/download/")) return "download";
        File tmp = new File(getFilesDir(), "update.apk.tmp");
        File dst = new File(getFilesDir(), "update.apk");
        HttpURLConnection conn = null;
        InputStream in = null;
        FileOutputStream out = null;
        try {
            URL u = new URL(url);
            conn = (HttpURLConnection) u.openConnection();
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(60000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "FinTech/Android");
            int code = conn.getResponseCode();
            if (code != 200) return "network";
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            in = conn.getInputStream();
            out = new FileOutputStream(tmp);
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                md.update(buf, 0, n);
            }
            out.flush();
            out.close();
            out = null;
            in.close();
            in = null;
            byte[] digest = md.digest();
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < digest.length; i++) sb.append(String.format("%02X", digest[i] & 0xFF));
            if (!expected.equals(sb.toString())) {
                tmp.delete();
                return "sha256";
            }
            if (dst.exists() && !dst.delete()) {
                tmp.delete();
                return "download";
            }
            if (!tmp.renameTo(dst)) {
                tmp.delete();
                return "download";
            }
            return null;
        } catch (Exception e) {
            return "network";
        } finally {
            try { if (out != null) out.close(); } catch (Exception ignored) { }
            try { if (in != null) in.close(); } catch (Exception ignored) { }
            if (conn != null) conn.disconnect();
            if (tmp.exists()) tmp.delete();
        }
    }

    /** Открывает установщик Android для скачанного APK; без разрешения — настройки «неизвестные источники». */
    private void tryInstallUpdate() {
        final File apk = new File(getFilesDir(), "update.apk");
        if (!apk.exists()) {
            notifyUpdateJs(false, "error", "download");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                startActivity(i);
            } catch (Exception e) {
                try { startActivity(new Intent(Settings.ACTION_SECURITY_SETTINGS)); } catch (Exception ignored) { }
            }
            notifyUpdateJs(true, "permission", "");
            return;
        }
        try {
            Uri uri = new Uri.Builder()
                    .scheme("content")
                    .authority(getPackageName() + UpdateFileProvider.AUTHORITY_SUFFIX)
                    .appendPath("update.apk")
                    .build();
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            notifyUpdateJs(true, "installing", "");
        } catch (Exception e) {
            notifyUpdateJs(false, "error", "download");
        }
    }

    private void notifyUpdateJs(final boolean ok, final String kind, final String message) {
        final String js = "window.__finTechUpdateResult && window.__finTechUpdateResult(" +
                (ok ? "true" : "false") + "," + jsString(kind == null ? "" : kind) + "," + jsString(message == null ? "" : message) + ")";
        if (web == null) return;
        web.post(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript(js, null);
            }
        });
    }

    private void notifyJs(final boolean ok) {
        pendingSaveText = null;
        web.post(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript("window.__finTechSaveResult && window.__finTechSaveResult(" + (ok ? "true" : "false") + ")", null);
            }
        });
    }

    private void notifyAutoBackupChosen(final boolean ok, final String name) {
        final String js = "window.__finTechAutoBackupChosen && window.__finTechAutoBackupChosen(" +
                (ok ? "true" : "false") + "," + jsString(name == null ? "" : name) + ")";
        web.post(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript(js, null);
            }
        });
    }

    private String autoBackupDisplayName(Uri uri) {
        String name = "";
        try {
            Cursor c = getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
            if (c != null) {
                try {
                    if (c.moveToFirst()) {
                        int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                        if (idx >= 0) name = c.getString(idx);
                    }
                } finally { c.close(); }
            }
        } catch (Exception ignored) { }
        if (name == null || name.length() == 0) {
            String last = uri.getLastPathSegment();
            name = last != null && last.length() > 0 ? last : "fintech-backup.json";
        }
        return name;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) result = new Uri[] { data.getData() };
            if (fileCallback != null) {
                fileCallback.onReceiveValue(result);
                fileCallback = null;
            }
            return;
        }
        if (requestCode == REQ_AUTO_BACKUP) {
            boolean ok = false;
            String name = "";
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                Uri uri = data.getData();
                try {
                    int takeFlags = data.getFlags()
                            & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                    if (takeFlags == 0) {
                        takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
                    }
                    getContentResolver().takePersistableUriPermission(uri, takeFlags);
                    name = autoBackupDisplayName(uri);
                    SharedPreferences sp = getSharedPreferences(AUTO_PREFS, MODE_PRIVATE);
                    sp.edit().putString(KEY_AUTO_URI, uri.toString()).putString(KEY_AUTO_NAME, name).apply();
                    ok = true;
                } catch (Exception e) {
                    ok = false;
                }
            }
            notifyAutoBackupChosen(ok, name);
            return;
        }
        if (requestCode == REQ_SAVE) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null && pendingSaveText != null) {
                OutputStream os = null;
                try {
                    os = getContentResolver().openOutputStream(data.getData());
                    if (os != null) {
                        os.write(pendingSaveText.getBytes(StandardCharsets.UTF_8));
                        os.flush();
                        Toast.makeText(this, "Сохранено: " + (pendingSaveName != null ? pendingSaveName : "файл"), Toast.LENGTH_SHORT).show();
                        notifyJs(true);
                    } else {
                        notifyJs(false);
                    }
                } catch (Exception e) {
                    Toast.makeText(this, "Не удалось сохранить файл", Toast.LENGTH_SHORT).show();
                    notifyJs(false);
                } finally {
                    if (os != null) {
                        try { os.close(); } catch (Exception ignored) { }
                    }
                }
            } else {
                notifyJs(false);
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (web != null) web.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
