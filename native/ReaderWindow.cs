using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace LightMarkDown
{
    /** 共享一个 WebView 的阅读窗口。 @author Codex @date 2026-12-15 */
    internal sealed class ReaderWindow : Form
    {
        private const string AppName = "LightMarkDown";
        private const string StartPage = LocalFiles.ReaderOrigin + "/index.html";
        private const string Dark = "dark";
        private const int DarkCaption = 20;
        private readonly WebView2 browser = new WebView2 { Dock = DockStyle.Fill };
        private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = Int32.MaxValue };
        private readonly List<string> pending = new List<string>();
        private bool ready;
        private bool hasChanges;
        private int pendingSaves;
        private Rectangle windowedBounds;
        private FormWindowState windowedState;
        private FormBorderStyle windowedBorder;

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int length);

        internal ReaderWindow(string[] paths)
        {
            pending.AddRange(paths);
            Text = AppName;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.White;
            var area = Screen.FromPoint(Cursor.Position).WorkingArea;
            float scale;
            using (var graphics = Graphics.FromHwnd(IntPtr.Zero)) scale = graphics.DpiX / 96f;
            MinimumSize = new Size((int)(540 * scale), (int)(360 * scale));
            Size = new Size(Math.Min(area.Width, (int)(1220 * scale)), Math.Min(area.Height, (int)(850 * scale)));
            Controls.Add(browser);
        }

        protected override async void OnShown(EventArgs e)
        {
            base.OnShown(e);
            try
            {
                string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    AppName, "WebView2");
                // 阅读视图以静态文字为主，避免为每个窗口尺寸分配 GPU 合成缓冲区。
                var options = new CoreWebView2EnvironmentOptions("--disable-gpu");
                var env = await CoreWebView2Environment.CreateAsync(null, profile, options);
                await browser.EnsureCoreWebView2Async(env);
                var view = browser.CoreWebView2;
                view.Settings.AreDevToolsEnabled = false;
                view.Settings.AreBrowserAcceleratorKeysEnabled = false;
                view.Settings.IsStatusBarEnabled = false;
                view.Settings.IsZoomControlEnabled = false;
                view.Settings.AreHostObjectsAllowed = false;
                view.Settings.IsGeneralAutofillEnabled = false;
                view.SetVirtualHostNameToFolderMapping(new Uri(StartPage).Host,
                    Path.Combine(Application.StartupPath, "web"), CoreWebView2HostResourceAccessKind.Deny);
                view.AddWebResourceRequestedFilter(LocalFiles.FileOrigin + "/*",
                    CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
                view.WebResourceRequested += (s, args) => LocalFiles.Serve(view, args);
                view.NewWindowRequested += (s, args) => args.Handled = true;
                view.NavigationStarting += (s, args) => args.Cancel = ready || args.Uri != StartPage;
                view.DownloadStarting += (s, args) => args.Cancel = true;
                view.WebMessageReceived += OnMessage;
                bool minimized = false;
                Resize += (s, args) => {
                    if (minimized == (WindowState == FormWindowState.Minimized)) return;
                    minimized = WindowState == FormWindowState.Minimized;
                    try {
                        view.MemoryUsageTargetLevel = minimized
                            ? CoreWebView2MemoryUsageTargetLevel.Low : CoreWebView2MemoryUsageTargetLevel.Normal;
                    } catch (NotImplementedException) { /* 较早的运行时不提供此选项。 */ }
                };
                view.Navigate(StartPage);
                browser.Focus();
            }
            catch (Exception ex)
            {
                if (IsDisposed) return;
                MessageBox.Show(this, "阅读器初始化失败，请检查 Microsoft Edge WebView2 运行时及程序文件。\n" +
                    ex.Message, AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }

        public void ReceiveFiles(string[] paths)
        {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            if (!ready || pendingSaves > 0) pending.AddRange(paths);
            else if (paths.Length > 0) Send(new { opened = LocalFiles.OpenPaths(paths) });
        }

        /** 在当前显示器切换无边框全屏，保留原窗口的还原位置和最大化状态。
         * @param 无
         * @return 切换后是否为全屏
         */
        private bool ToggleFullscreen()
        {
            bool entering = FormBorderStyle != FormBorderStyle.None;
            SuspendLayout();
            try
            {
                if (entering)
                {
                    // 先确定显示器，再从最大化还原。覆盖整屏时由 Windows 自动让出任务栏。
                    Rectangle display = Screen.FromControl(this).Bounds;
                    windowedState = WindowState;
                    windowedBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                    windowedBorder = FormBorderStyle;
                    WindowState = FormWindowState.Normal;
                    FormBorderStyle = FormBorderStyle.None;
                    Bounds = display;
                    BringToFront();
                }
                else
                {
                    WindowState = FormWindowState.Normal;
                    FormBorderStyle = windowedBorder;
                    Bounds = windowedBounds;
                    WindowState = windowedState;
                }
            }
            finally { ResumeLayout(true); }
            return entering;
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (ready && (hasChanges || pendingSaves > 0))
            {
                e.Cancel = true;
                Send(new { closing = true });
            }
            base.OnFormClosing(e);
        }

        private void Send(object message)
        {
            if (!IsDisposed) browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(message));
        }

        private void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (e.Source != StartPage) return;
            Request request;
            try { request = json.Deserialize<Request>(e.WebMessageAsJson); }
            catch (ArgumentException ex) { Send(new { error = ex.Message }); return; }
            if (request == null) return;
            if (request.method == Request.Changed)
            {
                hasChanges = request.dirty;
                Send(new { request.id });
                return;
            }
            if (request.method == Request.Save) pendingSaves++;
            // 离开 WebView 回调再打开系统对话框，避免 COM 消息循环重入。
            string[] dropped = request.method == Request.Drop
                ? e.AdditionalObjects.OfType<CoreWebView2File>().Select(f => f.Path).ToArray() : null;
            BeginInvoke(new Action(() => Dispatch(request, dropped)));
        }

        private async void Dispatch(Request request, string[] dropped)
        {
            try
            {
                object result = null;
                string value = request.value;
                switch (request.method)
                {
                    case "ready":
                        ready = true;
                        result = new {
                            guide = LocalFiles.Url(Path.Combine(Application.StartupPath, LocalFiles.Guide)),
                            opened = LocalFiles.OpenPaths(pending)
                        };
                        pending.Clear();
                        break;
                    case Request.Drop:
                        ReceiveFiles(dropped);
                        break;
                    case "pick":
                        using (var dialog = new OpenFileDialog { Multiselect = true, Filter = LocalFiles.PickerFilter,
                            RestoreDirectory = true, Title = "打开 Markdown 文件" })
                        {
                            if (dialog.ShowDialog(this) == DialogResult.OK) ReceiveFiles(dialog.FileNames);
                        }
                        break;
                    case "folder":
                        using (var dialog = new FolderBrowserDialog { Description = "选择 Markdown 文件夹",
                            ShowNewFolderButton = false })
                        {
                            if (dialog.ShowDialog(this) == DialogResult.OK) ReceiveFiles(new[] { dialog.SelectedPath });
                        }
                        break;
                    case "list":
                        result = await Task.Run(() => LocalFiles.ListFolder(value));
                        break;
                    case "history":
                        result = JumpLists.Update(request.pinned, request.recent);
                        break;
                    case "fullscreen":
                        result = ToggleFullscreen();
                        break;
                    case Request.Save:
                        result = await SaveDocument(request);
                        break;
                    case "exit":
                        hasChanges = false;
                        Close();
                        return;
                    case "title":
                        Text = String.IsNullOrEmpty(value) ? AppName : value + "  —  " + AppName;
                        break;
                    case "theme":
                        int dark = value == Dark ? 1 : 0;
                        DwmSetWindowAttribute(Handle, DarkCaption, ref dark, sizeof(int));
                        break;
                    case "reveal":
                        var path = LocalFiles.LocalPath(value);
                        if (!File.Exists(path)) throw new FileNotFoundException("找不到引用的文件。");
                        Process.Start("explorer.exe", "/select,\"" + path + "\"");
                        break;
                    case "external":
                        var link = new Uri(value);
                        if (link.Scheme == Uri.UriSchemeHttps || link.Scheme == Uri.UriSchemeHttp ||
                            link.Scheme == Uri.UriSchemeMailto)
                            Process.Start(new ProcessStartInfo(link.AbsoluteUri) { UseShellExecute = true });
                        break;
                    case "print":
                        browser.CoreWebView2.ShowPrintUI();
                        break;
                }
                Send(new { request.id, result });
            }
            catch (Exception ex)
            {
                Send(new { request.id, error = ex.Message });
            }
            finally
            {
                // 另存为对话框打开时也可能收到单实例转发。先让页面更新已保存路径，再处理新文件。
                if (request.method == Request.Save && --pendingSaves == 0 && pending.Count > 0)
                {
                    Send(new { opened = LocalFiles.OpenPaths(pending) });
                    pending.Clear();
                }
            }
        }

        /** 保存现有文档，另存时由用户选择新目标，避免覆盖其他标签的内容。
         * @param request 文本快照及读取时的原文件摘要
         * @return 保存后的地址和版本，取消时返回空
         */
        private async Task<object> SaveDocument(Request request)
        {
            bool newDocument = String.IsNullOrEmpty(request.value);
            string path = newDocument ? null : LocalFiles.LocalPath(request.value);
            string expected = request.hash;
            if (newDocument || request.asCopy)
            {
                using (var dialog = new SaveFileDialog {
                    Filter = "Markdown 文档|*.md|文本文件|*.txt|所有文件|*.*",
                    DefaultExt = "md", FileName = Path.GetFileName(path ?? request.suggestedName), RestoreDirectory = true,
                    OverwritePrompt = true, Title = newDocument ? "保存新文档" : "另存为 UTF-8 文档"
                })
                {
                    if (newDocument && !String.IsNullOrEmpty(request.folder))
                        dialog.InitialDirectory = LocalFiles.LocalPath(request.folder);
                    if (dialog.ShowDialog(this) != DialogResult.OK) return null;
                    path = LocalFiles.LocalPath(LocalFiles.Url(dialog.FileName));
                }
                if (request.openUrls.Select(LocalFiles.LocalPath).Contains(path, StringComparer.OrdinalIgnoreCase))
                    throw new IOException("目标文件已在标签页中打开，请选择其他文件名。");
                expected = File.Exists(path) ? await Task.Run(() => DocumentStore.HashFile(path)) : String.Empty;
            }
            else if (String.IsNullOrEmpty(expected))
                throw new IOException("无法核对原文档版本，请另存为。");
            string hash = await Task.Run(() => DocumentStore.Save(path, request.text, expected,
                request.encoding, newDocument || request.asCopy));
            return new { url = LocalFiles.Url(path), hash };
        }

        private sealed class Request
        {
            public const string Drop = "drop";
            public const string Changed = "changed";
            public const string Save = "save";
            public int id { get; set; }
            public string method { get; set; }
            public string value { get; set; }
            public string[] pinned { get; set; }
            public string[] recent { get; set; }
            public bool dirty { get; set; }
            public string text { get; set; }
            public string hash { get; set; }
            public string encoding { get; set; }
            public bool asCopy { get; set; }
            public string[] openUrls { get; set; }
            public string suggestedName { get; set; }
            public string folder { get; set; }
        }
    }
}
