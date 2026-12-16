using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

namespace LightMarkDown
{
    /** 处理文档中的本地附件，按文件类型决定打开还是定位。 @author Codex @date 2026-12-16 */
    internal static class Attachments
    {
        private const int NoAssociation = 1155, Cancelled = 1223;
        private const int OpenAfterChoosing = 0x00000004;
        private const int CancelledResult = unchecked((int)0x800704C7);
        private static readonly HashSet<string> Openable = new HashSet<string>(new[] {
            ".java", ".vue", ".jsx", ".tsx", ".ts", ".svelte", ".css", ".scss", ".less", ".html", ".htm",
            ".cs", ".vb", ".cpp", ".c", ".h", ".hpp", ".cc", ".go", ".rs", ".kt", ".swift", ".dart",
            ".sql", ".xml", ".json", ".jsonc", ".yaml", ".yml", ".toml", ".ini", ".properties", ".config",
            ".log", ".diff", ".patch", ".csv", ".tsv", ".pdf", ".rtf", ".docx", ".xlsx", ".pptx",
            ".odt", ".ods", ".odp", ".epub", ".drawio", ".vsdx", ".tif", ".tiff", ".heic",
            ".zip", ".rar", ".7z", ".tar", ".gz", ".mp3", ".wav", ".flac", ".m4a", ".mp4", ".mkv", ".mov"
        }, StringComparer.OrdinalIgnoreCase);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct OpenAsInfo
        {
            public string File;
            public string Class;
            public int Flags;
        }

        [DllImport("shell32.dll", ExactSpelling = true)]
        private static extern int SHOpenWithDialog(IntPtr owner, ref OpenAsInfo info);

        internal static void Reveal(string path)
        {
            if (!File.Exists(path)) throw new FileNotFoundException("找不到引用的文件或无权访问：" + path);
            string explorer = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe");
            using (Process.Start(new ProcessStartInfo(explorer, "/select,\"" + path + "\"") {
                UseShellExecute = false
            })) { }
        }

        internal static bool CanOpen(string path)
        {
            return Openable.Contains(Path.GetExtension(path)) &&
                !File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint);
        }

        /**
         * 只有明确支持的附件才交给系统默认应用。脚本、程序、快捷方式等只在资源管理器中选中。
         * @param path 已由 LocalFiles.LocalPath 校验过的本地绝对路径
         * @param owner 没有默认关联时用于显示“打开方式”的父窗口
         * @return 文件夹地址、定位提示或空值
         */
        internal static object Open(string path, IntPtr owner)
        {
            if (Directory.Exists(path))
                return new { folder = LocalFiles.Url(path.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar) };
            if (!File.Exists(path)) throw new FileNotFoundException("找不到引用的文件或无权访问：" + path);
            if (!CanOpen(path))
            {
                Reveal(path);
                return new { notice = "此文件类型或链接仅支持在资源管理器中定位。" };
            }
            try
            {
                using (Process.Start(new ProcessStartInfo(path) { UseShellExecute = true, Verb = "open" })) { }
            }
            catch (Win32Exception error)
            {
                if (error.NativeErrorCode == Cancelled) return null;
                if (error.NativeErrorCode != NoAssociation)
                    throw new IOException("无法打开 " + Path.GetFileName(path) + "，" + error.Message, error);
                var info = new OpenAsInfo { File = path, Flags = OpenAfterChoosing };
                int result = SHOpenWithDialog(owner, ref info);
                if (result != CancelledResult && result < 0)
                    throw new IOException("无法选择打开方式，请在 Windows 设置中为此文件类型指定默认应用。");
            }
            return null;
        }
    }
}
