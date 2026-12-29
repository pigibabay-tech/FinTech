using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace FinTechDesktop
{
    static class Program
    {
        public static string DataDir;
        public static string WebDir;
        public static string UserDataDir;
        public static bool SelfTest = false;
        public static string SelfTestPath = null;

        // встроенные веб-файлы: [путь внутри web/, имя ресурса в exe]
        public static readonly string[][] WebFiles = new string[][] {
            new string[] { "index.html", "web_index.html" },
            new string[] { "styles.css", "web_styles.css" },
            new string[] { "model.js", "web_model.js" },
            new string[] { "app.js", "web_app.js" },
            new string[] { "sw.js", "web_sw.js" },
            new string[] { "manifest.json", "web_manifest.json" },
            new string[] { "icons/favicon.svg", "web_icons_favicon.svg" },
            new string[] { "icons/icon-192.png", "web_icons_icon-192.png" },
            new string[] { "icons/icon-512.png", "web_icons_icon-512.png" }
        };

        [STAThread]
        static int Main(string[] args)
        {
            foreach (string a in args)
            {
                if (a == "--selftest") { SelfTest = true; }
                else if (a.StartsWith("--selftest=")) { SelfTest = true; SelfTestPath = a.Substring("--selftest=".Length); }
            }
            try
            {
                DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FinTech");
                WebDir = Path.Combine(DataDir, "web");
                UserDataDir = Path.Combine(DataDir, "WebView2");
                Directory.CreateDirectory(DataDir);
                EnsureWebFiles();
            }
            catch (Exception ex)
            {
                if (SelfTest) { WriteSelfTest(false, "web-extract-failed: " + ex.Message); return 2; }
                MessageBox.Show("Не удалось подготовить файлы приложения: " + ex.Message, "FinTech", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 2;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            MainForm form = new MainForm(SelfTest);
            Application.Run(form);
            if (SelfTest) return form.SelfTestOk ? 0 : 1;
            return 0;
        }

        static void EnsureWebFiles()
        {
            // Веб-файлы распаковываются при каждом запуске: это 9 небольших файлов
            // (< 200 КБ) и так исключены расхождения после обновления версии.
            Directory.CreateDirectory(WebDir);
            Directory.CreateDirectory(Path.Combine(WebDir, "icons"));
            Assembly asm = Assembly.GetExecutingAssembly();
            foreach (string[] pair in WebFiles)
            {
                string dest = Path.Combine(WebDir, pair[0].Replace('/', Path.DirectorySeparatorChar));
                using (Stream s = asm.GetManifestResourceStream(pair[1]))
                {
                    if (s == null) throw new Exception("нет встроенного ресурса " + pair[1]);
                    using (FileStream fs = File.Create(dest)) { s.CopyTo(fs); }
                }
            }
        }

        public static void WriteSelfTest(bool ok, string details)
        {
            try
            {
                string path = SelfTestPath != null ? SelfTestPath : Path.Combine(DataDir, "selftest.txt");
                File.WriteAllText(path, (ok ? "OK" : "FAIL") + Environment.NewLine + details, new UTF8Encoding(false));
            }
            catch (Exception) { }
        }
    }

    class MainForm : Form
    {
        readonly WebView2 web;
        readonly JavaScriptSerializer ser = new JavaScriptSerializer();
        readonly bool selfTest;
        bool selfTestDone = false;

        public bool SelfTestOk { get; private set; }

        public MainForm(bool selfTest)
        {
            this.selfTest = selfTest;
            ser.MaxJsonLength = int.MaxValue;
            ser.RecursionLimit = 64;

            Text = "FinTech — учёт личных финансов";
            Width = 1100;
            Height = 780;
            MinimumSize = new Size(380, 560);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(11, 16, 32);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }

            web = new WebView2();
            web.Dock = DockStyle.Fill;
            Controls.Add(web);
            Shown += async delegate { await InitAsync(); };
        }

        async Task InitAsync()
        {
            try
            {
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, Program.UserDataDir);
                await web.EnsureCoreWebView2Async(env);
                CoreWebView2 core = web.CoreWebView2;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.IsZoomControlEnabled = true;
                core.Settings.IsPasswordAutosaveEnabled = false;
                core.Settings.IsGeneralAutofillEnabled = false;
                core.WebMessageReceived += OnWebMessage;
                core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e)
                {
                    e.Handled = true;
                    try { Process.Start(e.Uri); } catch (Exception) { }
                };
                core.SetVirtualHostNameToFolderMapping("fintech.local", Program.WebDir, CoreWebView2HostResourceAccessKind.Allow);
                core.NavigationCompleted += OnNavigationCompleted;
                web.Source = new Uri("https://fintech.local/index.html");
            }
            catch (Exception ex)
            {
                if (selfTest) { FinishSelfTest(false, "init-failed: " + ex.Message); return; }
                MessageBox.Show(
                    "Не удалось запустить веб-движок WebView2. Установите Microsoft Edge WebView2 Runtime.\n\n" + ex.Message,
                    "FinTech", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }

        void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string requestId = "";
            try
            {
                Dictionary<string, object> msg = ser.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
                if (msg == null || !msg.ContainsKey("type")) return;
                string msgType = Convert.ToString(msg["type"]);
                // Курсы ЦБ РФ (0.7.1): запрос идёт из нативной части без CORS,
                // результат возвращается в страницу сообщением ratesResult.
                if (msgType == "fetchRates")
                {
                    requestId = msg.ContainsKey("requestId") ? Convert.ToString(msg["requestId"]) : "";
                    FetchRatesFromCbr(requestId);
                    return;
                }
                // Автоимпорт папки (0.7.3): выбор папки с выписками CSV и чтение новых файлов.
                if (msgType == "chooseImportFolder")
                {
                    requestId = msg.ContainsKey("requestId") ? Convert.ToString(msg["requestId"]) : "";
                    HandleChooseImportFolder(requestId);
                    return;
                }
                if (msgType == "scanImportFolder")
                {
                    requestId = msg.ContainsKey("requestId") ? Convert.ToString(msg["requestId"]) : "";
                    string folderPath = msg.ContainsKey("path") ? Convert.ToString(msg["path"]) : "";
                    HandleScanImportFolder(requestId, folderPath);
                    return;
                }
                // Обновление приложения (0.7.16): скачать архив релиза, проверить SHA-256 и подготовить замену.
                if (msgType == "updateDownload")
                {
                    requestId = msg.ContainsKey("requestId") ? Convert.ToString(msg["requestId"]) : "";
                    string updUrl = msg.ContainsKey("url") ? Convert.ToString(msg["url"]) : "";
                    string updSha = msg.ContainsKey("sha256") ? Convert.ToString(msg["sha256"]) : "";
                    long updSize = 0;
                    if (msg.ContainsKey("size")) { try { updSize = Convert.ToInt64(msg["size"]); } catch (Exception) { updSize = 0; } }
                    HandleUpdateDownload(requestId, updUrl, updSha, updSize);
                    return;
                }
                if (msgType != "saveFile") return;

                string name = msg.ContainsKey("name") ? Convert.ToString(msg["name"]) : "fintech-file";
                string mime = msg.ContainsKey("mime") ? Convert.ToString(msg["mime"]) : "";
                string text = msg.ContainsKey("text") ? Convert.ToString(msg["text"]) : "";
                requestId = msg.ContainsKey("requestId") ? Convert.ToString(msg["requestId"]) : "";

                bool ok = false;
                string error = "";
                using (SaveFileDialog dlg = new SaveFileDialog())
                {
                    dlg.FileName = SafeFileName(name);
                    if (mime.IndexOf("json", StringComparison.OrdinalIgnoreCase) >= 0)
                        dlg.Filter = "Бэкап FinTech (*.json)|*.json|Все файлы (*.*)|*.*";
                    else if (mime.IndexOf("csv", StringComparison.OrdinalIgnoreCase) >= 0)
                        dlg.Filter = "Таблица CSV (*.csv)|*.csv|Все файлы (*.*)|*.*";
                    else
                        dlg.Filter = "Все файлы (*.*)|*.*";
                    dlg.OverwritePrompt = true;
                    if (dlg.ShowDialog(this) == DialogResult.OK)
                    {
                        try
                        {
                            File.WriteAllText(dlg.FileName, text, new UTF8Encoding(false));
                            ok = true;
                        }
                        catch (Exception ex)
                        {
                            error = ex.Message;
                            MessageBox.Show("Не удалось сохранить файл: " + ex.Message, "FinTech", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        }
                    }
                    else error = "cancelled";
                }

                Dictionary<string, object> reply = new Dictionary<string, object>();
                reply["type"] = "saveFileResult";
                reply["requestId"] = requestId;
                reply["ok"] = ok;
                reply["error"] = error;
                web.CoreWebView2.PostWebMessageAsJson(ser.Serialize(reply));
            }
            catch (Exception ex)
            {
                try
                {
                    Dictionary<string, object> reply = new Dictionary<string, object>();
                    reply["type"] = "saveFileResult";
                    reply["requestId"] = requestId;
                    reply["ok"] = false;
                    reply["error"] = ex.Message;
                    web.CoreWebView2.PostWebMessageAsJson(ser.Serialize(reply));
                }
                catch (Exception) { }
            }
        }

        static string FetchCbrXml(int timeoutMs)
        {
            // .NET Framework по умолчанию может не включать TLS 1.2, а cbr.ru его требует.
            try { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12 | SecurityProtocolType.Tls11; } catch (Exception) { }
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create("https://www.cbr.ru/scripts/XML_daily.asp");
            req.Method = "GET";
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.UserAgent = "FinTech/" + VersionInfo.AppVersion;
            req.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (Stream s = resp.GetResponseStream())
            using (StreamReader sr = new StreamReader(s, Encoding.GetEncoding(1251)))
            {
                if (resp.StatusCode != HttpStatusCode.OK) return "";
                return sr.ReadToEnd();
            }
        }

        void HandleChooseImportFolder(string requestId)
        {
            string path = "";
            bool ok = false;
            string error = "";
            using (FolderBrowserDialog dlg = new FolderBrowserDialog())
            {
                dlg.Description = "Выберите папку с CSV-выписками банка (например, «Загрузки»)";
                dlg.ShowNewFolderButton = false;
                if (dlg.ShowDialog(this) == DialogResult.OK)
                {
                    path = dlg.SelectedPath;
                    ok = true;
                }
                else error = "cancelled";
            }
            Dictionary<string, object> reply = new Dictionary<string, object>();
            reply["type"] = "importFolderResult";
            reply["requestId"] = requestId;
            reply["ok"] = ok;
            reply["path"] = path;
            reply["error"] = error;
            web.CoreWebView2.PostWebMessageAsJson(ser.Serialize(reply));
        }

        void HandleScanImportFolder(string requestId, string path)
        {
            Dictionary<string, object> scan = ScanCsvFolder(path);
            Dictionary<string, object> reply = new Dictionary<string, object>();
            reply["type"] = "importFolderScan";
            reply["requestId"] = requestId;
            reply["ok"] = scan["ok"];
            reply["folder"] = path;
            reply["files"] = scan["files"];
            reply["error"] = scan["error"];
            web.CoreWebView2.PostWebMessageAsJson(ser.Serialize(reply));
        }

        // Читает CSV-файлы верхнего уровня папки (не больше 30 последних, до 2 МБ каждый,
        // суммарно до 4 МБ текста). Ничего никуда не отправляет.
        static Dictionary<string, object> ScanCsvFolder(string path)
        {
            List<Dictionary<string, object>> files = new List<Dictionary<string, object>>();
            bool ok = true;
            string error = "";
            try
            {
                if (string.IsNullOrEmpty(path) || !Directory.Exists(path))
                {
                    ok = false;
                    error = "not_found";
                }
                else
                {
                    FileInfo[] all = new DirectoryInfo(path).GetFiles("*.csv");
                    Array.Sort(all, delegate(FileInfo a, FileInfo b) { return a.LastWriteTimeUtc.CompareTo(b.LastWriteTimeUtc); });
                    int start = all.Length > 30 ? all.Length - 30 : 0;
                    long total = 0;
                    DateTime epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
                    for (int i = start; i < all.Length; i++)
                    {
                        FileInfo fi = all[i];
                        if (fi.Length > 2 * 1024 * 1024) continue;
                        if (total + fi.Length > 4 * 1024 * 1024) break;
                        string text;
                        try { text = ReadCsvFileText(fi.FullName); }
                        catch (Exception) { continue; }
                        total += fi.Length;
                        Dictionary<string, object> f = new Dictionary<string, object>();
                        f["name"] = fi.Name;
                        f["size"] = fi.Length;
                        f["mtime"] = (long)(fi.LastWriteTimeUtc - epoch).TotalMilliseconds;
                        f["text"] = text;
                        files.Add(f);
                    }
                }
            }
            catch (Exception ex)
            {
                ok = false;
                error = ex.Message;
            }
            Dictionary<string, object> result = new Dictionary<string, object>();
            result["ok"] = ok;
            result["files"] = files;
            result["error"] = error;
            return result;
        }

        static string ReadCsvFileText(string path)
        {
            byte[] bytes = File.ReadAllBytes(path);
            try
            {
                UTF8Encoding strict = new UTF8Encoding(false, true);
                string s = strict.GetString(bytes);
                if (s.Length > 0 && s[0] == '\uFEFF') s = s.Substring(1);
                return s;
            }
            catch (Exception) { }
            string s2 = Encoding.GetEncoding(1251).GetString(bytes);
            if (s2.Length > 0 && s2[0] == '\uFEFF') s2 = s2.Substring(1);
            return s2;
        }

        void FetchRatesFromCbr(string requestId)
        {
            Task.Run(delegate
            {
                bool ok = false;
                string data = "";
                string error = "";
                try
                {
                    data = FetchCbrXml(15000);
                    ok = !string.IsNullOrEmpty(data);
                    if (!ok) error = "empty";
                }
                catch (Exception ex)
                {
                    error = ex.Message;
                    data = "";
                    ok = false;
                }
                try
                {
                    BeginInvoke((Action)delegate
                    {
                        try
                        {
                            Dictionary<string, object> reply = new Dictionary<string, object>();
                            reply["type"] = "ratesResult";
                            reply["requestId"] = requestId;
                            reply["ok"] = ok;
                            reply["data"] = data;
                            reply["error"] = error;
                            web.CoreWebView2.PostWebMessageAsJson(ser.Serialize(reply));
                        }
                        catch (Exception) { }
                    });
                }
                catch (Exception) { }
            });
        }

        // ---- Обновление приложения (0.7.16, Windows; 0.7.19 — занятость, лимиты, безопасный скрипт) ----
        // Скачивает FinTech-<версия>-win64.zip с релиза GitHub, сверяет SHA-256, распаковывает
        // во временную папку и запускает PowerShell-скрипт: после закрытия приложения он
        // копирует новые файлы в папку программы и запускает FinTech.exe заново.
        static volatile bool UpdateBusy = false;

        void PostUpdateResult(string requestId, bool ok, string error)
        {
            try
            {
                Dictionary<string, object> reply = new Dictionary<string, object>();
                reply["type"] = "updateResult";
                reply["requestId"] = requestId;
                reply["ok"] = ok;
                reply["error"] = error;
                web.CoreWebView2.PostWebMessageAsJson(ser.Serialize(reply));
            }
            catch (Exception) { }
        }

        void HandleUpdateDownload(string requestId, string url, string sha256, long expectedSize)
        {
            // 0.7.19: одна загрузка за раз; повторный запрос получает 'busy', а не вторую гонку в temp.
            if (UpdateBusy)
            {
                PostUpdateResult(requestId, false, "busy");
                return;
            }
            UpdateBusy = true;
            Task.Run(delegate
            {
                bool ok = false;
                string error = "";
                try { UpdateDownloadWork(url, sha256, expectedSize, out error, out ok); }
                catch (Exception) { error = "download"; ok = false; }
                try
                {
                    BeginInvoke((Action)delegate
                    {
                        PostUpdateResult(requestId, ok, error);
                        if (ok)
                        {
                            try { Close(); } catch (Exception) { UpdateBusy = false; }
                        }
                        else
                        {
                            UpdateBusy = false;
                        }
                    });
                }
                catch (Exception) { UpdateBusy = false; }
            });
        }

        static void CleanupQuiet(string dir)
        {
            try { if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch (Exception) { }
        }

        // 0.7.20: убираем старые временные каталоги обновлений (старше суток), оставшиеся после сбоев/запуска из temp.
        static void CleanupStaleUpdateDirs()
        {
            try
            {
                DateTime cutoff = DateTime.UtcNow.AddDays(-1);
                foreach (string dir in Directory.GetDirectories(Path.GetTempPath(), "fintech-update*"))
                {
                    try
                    {
                        if (Directory.GetLastWriteTimeUtc(dir) < cutoff) CleanupQuiet(dir);
                    }
                    catch (Exception) { }
                }
            }
            catch (Exception) { }
        }

        static void UpdateDownloadWork(string url, string sha256, long expectedSize, out string error, out bool ok)
        {
            ok = false;
            error = "";
            try { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12 | SecurityProtocolType.Tls11; } catch (Exception) { }
            string expected = (sha256 ?? "").Trim().ToUpperInvariant();
            if (expected.Length != 64) { error = "no-sha"; return; }
            Uri uri;
            if (!Uri.TryCreate(url ?? "", UriKind.Absolute, out uri) || uri.Scheme != "https" ||
                !string.Equals(uri.Host, "github.com", StringComparison.OrdinalIgnoreCase) ||
                !uri.AbsolutePath.StartsWith("/pigibabay-tech/FinTech/releases/download/", StringComparison.OrdinalIgnoreCase))
            { error = "download"; return; }
            // 0.7.19: свой каталог на каждую попытку (не мешает другим) + лимит размера и общий дедлайн.
            CleanupStaleUpdateDirs();
            string tmp = Path.Combine(Path.GetTempPath(), "fintech-update-" + Guid.NewGuid().ToString("N"));
            string zipPath = Path.Combine(tmp, "update.zip");
            string newDir = Path.Combine(tmp, "new");
            long maxBytes = expectedSize > 0 ? expectedSize : 200L * 1024 * 1024;
            if (maxBytes > 400L * 1024 * 1024) maxBytes = 400L * 1024 * 1024;
            try { Directory.CreateDirectory(tmp); }
            catch (Exception) { error = "download"; return; }
            // 1. Скачиваем архив (лимит байт, общий дедлайн 120 с, конечный хост после редиректов — GitHub).
            // 0.7.20: ошибки внутри using — через исключение, очистка tmp только после закрытия потоков.
            DateTime deadline = DateTime.UtcNow.AddSeconds(120);
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(uri);
                req.Method = "GET";
                req.Timeout = 30000;
                req.ReadWriteTimeout = 30000;
                req.UserAgent = "FinTech/" + VersionInfo.AppVersion;
                req.AllowAutoRedirect = true;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (Stream rs = resp.GetResponseStream())
                using (FileStream fs = File.Create(zipPath))
                {
                    if (resp.StatusCode != HttpStatusCode.OK) throw new IOException("status");
                    Uri finalUri = resp.ResponseUri;
                    string fhost = finalUri != null ? finalUri.Host : "";
                    bool finalOk = finalUri != null && string.Equals(finalUri.Scheme, "https", StringComparison.OrdinalIgnoreCase) &&
                        (string.Equals(fhost, "github.com", StringComparison.OrdinalIgnoreCase) ||
                         fhost.EndsWith(".githubusercontent.com", StringComparison.OrdinalIgnoreCase));
                    if (!finalOk) throw new IOException("host");
                    byte[] buf = new byte[65536];
                    long total = 0;
                    int n;
                    while ((n = rs.Read(buf, 0, buf.Length)) > 0)
                    {
                        total += n;
                        if (total > maxBytes || DateTime.UtcNow > deadline) throw new IOException("limit");
                        fs.Write(buf, 0, n);
                    }
                    if (expectedSize > 0 && total != expectedSize) throw new IOException("size");
                }
            }
            catch (WebException wex)
            {
                HttpWebResponse hr = wex.Response as HttpWebResponse;
                if (hr != null && (int)hr.StatusCode >= 400) error = "http-" + (int)hr.StatusCode;
                else error = "network";
                CleanupQuiet(tmp);
                return;
            }
            catch (Exception) { error = "download"; CleanupQuiet(tmp); return; }
            // 2. SHA-256 (обязательно)
            string actual;
            try
            {
                using (SHA256 sha = SHA256.Create())
                using (FileStream fs = File.OpenRead(zipPath))
                {
                    actual = BitConverter.ToString(sha.ComputeHash(fs)).Replace("-", "").ToUpperInvariant();
                }
            }
            catch (Exception) { error = "download"; CleanupQuiet(tmp); return; }
            if (!string.Equals(actual, expected, StringComparison.Ordinal)) { error = "sha256"; CleanupQuiet(tmp); return; }
            // 3. Распаковка
            try { ZipFile.ExtractToDirectory(zipPath, newDir); }
            catch (Exception) { error = "download"; CleanupQuiet(tmp); return; }
            string newExe = Path.Combine(newDir, "FinTech.exe");
            if (!File.Exists(newExe)) { error = "download"; CleanupQuiet(tmp); return; }
            // 4. Папка программы и права на запись
            string installDir;
            try { installDir = Path.GetDirectoryName(Process.GetCurrentProcess().MainModule.FileName); }
            catch (Exception) { installDir = AppDomain.CurrentDomain.BaseDirectory; }
            if (string.IsNullOrEmpty(installDir) || !Directory.Exists(installDir)) { error = "no-write"; CleanupQuiet(tmp); return; }
            try
            {
                string probe = Path.Combine(installDir, ".fintech-update-test");
                File.WriteAllText(probe, "1");
                File.Delete(probe);
            }
            catch (Exception) { error = "no-write"; CleanupQuiet(tmp); return; }
            // 5. Скрипт применения: ждёт завершения именно нашего PID (0.7.19), проверяет доступность
            // всех целевых файлов на запись до копирования (без частичной замены), при неудаче
            // перезапускает прежнюю версию и не оставляет приложение работать из temp с удалением temp.
            string ps1 = Path.Combine(tmp, "apply-update.ps1");
            string pid = Process.GetCurrentProcess().Id.ToString();
            string script =
                "Start-Sleep -Milliseconds 600\r\n" +
                "$procId = " + pid + "\r\n" +
                "for ($i = 0; $i -lt 40; $i++) {\r\n" +
                "  if (-not (Get-Process -Id $procId -ErrorAction SilentlyContinue)) { break }\r\n" +
                "  Start-Sleep -Milliseconds 500\r\n" +
                "}\r\n" +
                "$src = '" + newDir.Replace("'", "''") + "'\r\n" +
                "$dst = '" + installDir.Replace("'", "''") + "'\r\n" +
                "$root = Split-Path -Parent $src\r\n" +
                "if (Get-Process -Id $procId -ErrorAction SilentlyContinue) {\r\n" +
                "  if (-not (Get-Process -Name 'FinTech' -ErrorAction SilentlyContinue)) { try { Start-Process -FilePath (Join-Path $dst 'FinTech.exe') -ErrorAction Stop } catch { } }\r\n" +
                "  Remove-Item -Path $root -Recurse -Force -ErrorAction SilentlyContinue\r\n" +
                "  exit 1\r\n" +
                "}\r\n" +
                "$locked = $false\r\n" +
                "foreach ($f in (Get-ChildItem -Path $src -File)) {\r\n" +
                "  $t = Join-Path $dst $f.Name\r\n" +
                "  if (Test-Path -LiteralPath $t) {\r\n" +
                "    try { $fs = [IO.File]::Open($t, 'Open', 'Write', 'None'); $fs.Close() } catch { $locked = $true }\r\n" +
                "  }\r\n" +
                "}\r\n" +
                "if ($locked) {\r\n" +
                "  if (-not (Get-Process -Name 'FinTech' -ErrorAction SilentlyContinue)) { try { Start-Process -FilePath (Join-Path $dst 'FinTech.exe') -ErrorAction Stop } catch { } }\r\n" +
                "  Remove-Item -Path $root -Recurse -Force -ErrorAction SilentlyContinue\r\n" +
                "  exit 2\r\n" +
                "}\r\n" +
                "$done = $false\r\n" +
                "for ($t = 0; $t -lt 3 -and -not $done; $t++) {\r\n" +
                "  try {\r\n" +
                "    Copy-Item -Path (Join-Path $src '*') -Destination $dst -Recurse -Force -ErrorAction Stop\r\n" +
                "    $done = $true\r\n" +
                "  } catch { Start-Sleep -Milliseconds 700 }\r\n" +
                "}\r\n" +
                "if ($done) {\r\n" +
                "  try {\r\n" +
                "    Start-Process -FilePath (Join-Path $dst 'FinTech.exe') -ErrorAction Stop\r\n" +
                "    Start-Sleep -Seconds 2\r\n" +
                "    Remove-Item -Path $root -Recurse -Force -ErrorAction SilentlyContinue\r\n" +
                "    exit 0\r\n" +
                "  } catch { }\r\n" +
                "}\r\n" +
                "try { Start-Process -FilePath (Join-Path $src 'FinTech.exe') -ErrorAction Stop } catch { }\r\n";
            try { File.WriteAllText(ps1, script, new UTF8Encoding(true)); }
            catch (Exception) { error = "download"; CleanupQuiet(tmp); return; }
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "powershell.exe";
                psi.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + ps1 + "\"";
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                Process.Start(psi);
            }
            catch (Exception) { error = "download"; CleanupQuiet(tmp); return; }
            ok = true;
        }

        async void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (!selfTest || selfTestDone) return;
            if (!e.IsSuccess)
            {
                await Task.Delay(100);
                if (!selfTestDone) { selfTestDone = true; FinishSelfTest(false, "navigation-failed: " + e.WebErrorStatus); }
                return;
            }
            selfTestDone = true;
            try
            {
                await Task.Delay(1000);
                string js = "JSON.stringify({title:document.title,footer:(document.querySelector('.foot')||{}).textContent||''," +
                    "platform:document.documentElement.getAttribute('data-platform')||''," +
                    "hasModel:typeof window.FinModel==='object'," +
                    "hasBudget:typeof (window.FinModel||{}).budgetAdvice==='function'," +
                    "hasRecurring:typeof (window.FinModel||{}).applyRecurring==='function'," +
                    "hasRates:typeof (window.FinModel||{}).parseCbrRates==='function'," +
                    "hasAutomation:typeof (window.FinModel||{}).parseBankNotification==='function'," +
                    "welcome:!!(document.getElementById('welcome')&&!document.getElementById('welcome').hidden)," +
                    "dialog:!!document.getElementById('txDialog')})";
                string raw = await web.CoreWebView2.ExecuteScriptAsync(js);
                string json = ser.Deserialize<string>(raw);
                bool ok = json != null
                    && json.Contains("\"hasModel\":true")
                    && json.Contains("\"hasBudget\":true")
                    && json.Contains("\"hasRecurring\":true")
                    && json.Contains("\"hasRates\":true")
                    && json.Contains("\"hasAutomation\":true")
                    && json.Contains("\"dialog\":true")
                    && json.Contains("\"platform\":\"windows\"")
                    && json.Contains("FinTech " + VersionInfo.AppVersion);
                // Нативный запрос курсов ЦБ: проверяем мост best-effort (без сети selftest не падает).
                string ratesCheck = "skip";
                if (ok)
                {
                    try
                    {
                        string xml = FetchCbrXml(8000);
                        if (!string.IsNullOrEmpty(xml))
                        {
                            string jsParse = "(function(x){try{var r=window.FinModel.parseCbrRates(x);return r&&r.ok?r.count:0}catch(e){return 0}})(" + ser.Serialize(xml) + ")";
                            string cntRaw = await web.CoreWebView2.ExecuteScriptAsync(jsParse);
                            int cnt = 0;
                            int.TryParse(cntRaw, out cnt);
                            if (cnt > 0) ratesCheck = "ok:" + cnt;
                            else { ok = false; ratesCheck = "parse-failed"; }
                        }
                        else ratesCheck = "skip:empty";
                    }
                    catch (Exception rex) { ratesCheck = "skip:" + rex.Message; }
                }
                // Нативный скан папки CSV: проверяем на временной папке с образцом (best-effort).
                string folderCheck = "skip";
                if (ok)
                {
                    string tmp = Path.Combine(Path.GetTempPath(), "fintech-selftest-" + Process.GetCurrentProcess().Id);
                    try
                    {
                        Directory.CreateDirectory(tmp);
                        File.WriteAllText(Path.Combine(tmp, "test.csv"),
                            "Дата;Сумма;Категория;Комментарий\r\n2026-12-28;-100,00;Продукты;Тест",
                            new UTF8Encoding(false));
                        Dictionary<string, object> scan = ScanCsvFolder(tmp);
                        List<Dictionary<string, object>> fl = scan["files"] as List<Dictionary<string, object>>;
                        if (Convert.ToBoolean(scan["ok"]) && fl != null && fl.Count == 1 && Convert.ToString(fl[0]["text"]).Contains("Продукты"))
                            folderCheck = "ok:" + fl.Count;
                        else { ok = false; folderCheck = "failed"; }
                    }
                    catch (Exception fex) { folderCheck = "skip:" + fex.Message; }
                    finally { try { Directory.Delete(tmp, true); } catch (Exception) { } }
                }
                FinishSelfTest(ok, (json ?? "(null)") + " nativeRates=" + ratesCheck + " nativeFolder=" + folderCheck);
            }
            catch (Exception ex)
            {
                FinishSelfTest(false, "script-failed: " + ex.Message);
            }
        }

        void FinishSelfTest(bool ok, string details)
        {
            SelfTestOk = ok;
            Program.WriteSelfTest(ok, details);
            try
            {
                if (IsHandleCreated) BeginInvoke((Action)(delegate { Close(); }));
                else Close();
            }
            catch (Exception) { }
        }

        static string SafeFileName(string name)
        {
            if (string.IsNullOrEmpty(name)) return "fintech-file";
            foreach (char c in Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
            return name;
        }
    }
}
