using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace LightMarkDown
{
    /** 只向阅读视图提供本地文档和图片。 @author Codex @date 2026-12-15 */
    internal static class LocalFiles
    {
        internal const string ReaderOrigin = "https://reader.invalid";
        internal const string FileOrigin = "https://files.local";
        internal const string Guide = @"guide\阅读指南.md";
        internal const string NewDocumentArgument = "--new";
        internal const string PickerFilter = "Markdown 和文本|*.md;*.markdown;*.mdown;*.mkd;*.mkdn;*.mdx;*.txt|所有文件|*.*";
        private const string PlainText = "text/plain";
        private const string ResponseHeaders = "Access-Control-Allow-Origin: " + ReaderOrigin +
            "\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Type: ";
        private static readonly HashSet<string> Documents = new HashSet<string>(
            new[] { ".md", ".markdown", ".mdown", ".mkd", ".mkdn", ".mdx", ".txt" },
            StringComparer.OrdinalIgnoreCase);
        private static readonly Dictionary<string, string> ImageTypes =
            new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
                {".png","image/png"}, {".jpg","image/jpeg"}, {".jpeg","image/jpeg"},
                {".gif","image/gif"}, {".svg","image/svg+xml"}, {".webp","image/webp"},
                {".avif","image/avif"}, {".bmp","image/bmp"}, {".ico","image/x-icon"}
            };

        internal static bool IsDocument(string path)
        {
            return Documents.Contains(Path.GetExtension(path));
        }

        internal static string LocalPath(string url)
        {
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || !uri.IsFile || uri.IsUnc)
                throw new IOException("仅支持本地磁盘文件。");
            string path = uri.LocalPath;
            const int DrivePrefix = 2, RootLength = 3;
            if (path.Length < RootLength || !Char.IsLetter(path[0]) ||
                path[1] != Path.VolumeSeparatorChar || path[DrivePrefix] != Path.DirectorySeparatorChar ||
                path.IndexOf(Path.VolumeSeparatorChar, DrivePrefix) >= 0 ||
                path.IndexOfAny(Path.GetInvalidPathChars()) >= 0)
                throw new IOException("本地文件路径无效，请检查盘符、文件名和行号格式。");
            return Path.GetFullPath(path);
        }

        internal static string Url(string path)
        {
            return new Uri(Path.GetFullPath(path)).AbsoluteUri;
        }

        internal static object OpenPaths(IEnumerable<string> paths)
        {
            var files = new List<string>();
            var opened = new List<string>();
            bool newDocument = false;
            string folder = null;
            string error = null;
            foreach (string path in paths)
            {
                if (path == NewDocumentArgument) newDocument = true;
                else if (path.StartsWith(@"\\")) error = "请通过本地磁盘打开文件。";
                else if (IsDocument(path) && File.Exists(path))
                {
                    string url = Url(path);
                    files.Add(url);
                    opened.Add(url);
                }
                else if (Directory.Exists(path)) folder = Url(path.TrimEnd('\\') + "\\");
                else if (IsDocument(path)) files.Add(Url(path));
                else error = "不支持的文件类型：" + Path.GetFileName(path);
            }
            return new { files, folder, error, opened, newDocument };
        }

        internal static object ListFolder(string url)
        {
            var dir = new DirectoryInfo(LocalPath(url));
            const FileAttributes ignored = FileAttributes.Hidden | FileAttributes.System;
            return dir.EnumerateFileSystemInfos()
                .Where(f => (f.Attributes & ignored) == 0 && (f is DirectoryInfo || IsDocument(f.Name)))
                .OrderBy(f => f is FileInfo).ThenBy(f => f.Name, StringComparer.CurrentCultureIgnoreCase)
                .Select(f => Url(f.FullName + (f is DirectoryInfo ? "\\" : ""))).ToArray();
        }

        /** 按需读取单个文件，避免正文经过 JSON 编解码和持久缓存。
         * @param view 当前浏览器
         * @param e 本地资源请求
         * @return 通过响应流交付数据
         */
        internal static async void Serve(CoreWebView2 view, CoreWebView2WebResourceRequestedEventArgs e)
        {
            const string FilePrefix = "file:///";
            const string Get = "GET";
            var env = view.Environment;
            var request = e.Request;
            using (var deferral = e.GetDeferral())
            {
                try
                {
                    var uri = new Uri(request.Uri);
                    string path = LocalPath(FilePrefix + uri.AbsolutePath.TrimStart('/'));
                    string mime = PlainText;
                    bool document = e.ResourceContext == CoreWebView2WebResourceContext.Fetch ||
                        e.ResourceContext == CoreWebView2WebResourceContext.XmlHttpRequest;
                    bool allowed = e.ResourceContext == CoreWebView2WebResourceContext.Image
                        ? ImageTypes.TryGetValue(Path.GetExtension(path), out mime)
                        : document && IsDocument(path);
                    if (allowed && request.Method == Get)
                    {
                        Stream content = await Task.Run(() => OpenContent(path));
                        e.Response = env.CreateWebResourceResponse(content, 200, "OK", ResponseHeaders + mime);
                        return;
                    }
                }
                catch (Exception ex) { System.Diagnostics.Trace.TraceWarning(ex.Message); }
                e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", ResponseHeaders + PlainText);
            }
        }

        /** 小文档立即释放句柄，大文档按 WebView 的读取进度传输，允许编辑器覆盖或重命名文件。
         * @param path 本地文档或图片
         * @return 提交给 WebView 的只读流
         */
        private static Stream OpenContent(string path)
        {
            const int BufferLimit = 80 * 1024;
            if (new FileInfo(path).Length < BufferLimit)
                return new MemoryStream(File.ReadAllBytes(path), false);
            return new FileStream(path, FileMode.Open, FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete, BufferLimit, FileOptions.SequentialScan);
        }
    }
}
