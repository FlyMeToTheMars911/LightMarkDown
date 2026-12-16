using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using System.Windows.Shell;

namespace LightMarkDown
{
    /** 维护任务栏的应用置顶和最近文档，系统固定项由 Windows 管理。
     * @author Codex
     * @date 2026-12-16
     */
    internal static class JumpLists
    {
        private const string Pinned = "应用置顶";
        private const string Recent = "最近";
        private static JumpList list;
        private static readonly List<string> Removed = new List<string>();

        /** 沿用 Windows 分配给当前可执行文件的任务栏标识，兼容已有快捷方式。
         * @param 无
         * @return 无
         */
        internal static void Initialize()
        {
            try
            {
                list = new JumpList();
                list.JumpItemsRejected += OnRejected;
            }
            catch (Exception ex)
            {
                Trace.TraceWarning("无法初始化任务栏列表：{0}", ex.Message);
            }
        }

        /** 在主窗口 STA 线程提交自定义分组，不注册文件关联。
         * @param pinnedUrls 按置顶顺序提供的文件 URL
         * @param recentUrls 按最近使用顺序提供的文件 URL
         * @return 用户从任务栏移除的文件 URL，供调用方同步记录
         */
        internal static string[] Update(string[] pinnedUrls, string[] recentUrls)
        {
            Removed.Clear();
            if (list == null) return Removed.ToArray();
            try
            {
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var pinned = Tasks(pinnedUrls, Pinned, seen);
                list.JumpItems.Clear();
                list.JumpItems.Add(CreateTask("新建", "新建 Markdown 文档", LocalFiles.NewDocumentArgument));
                // .NET Framework 的 JumpList 按分组首次出现的逆序提交，组内顺序不变。
                list.JumpItems.AddRange(Tasks(recentUrls, Recent, seen));
                list.JumpItems.AddRange(pinned);
                list.Apply();
            }
            catch (Exception ex)
            {
                Trace.TraceWarning("无法更新任务栏列表：{0}", ex.Message);
            }
            return Removed.ToArray();
        }

        private static JumpTask CreateTask(string title, string description, string arguments, string category = null)
        {
            return new JumpTask {
                CustomCategory = category,
                Title = title,
                Description = description,
                ApplicationPath = Application.ExecutablePath,
                IconResourcePath = Application.ExecutablePath,
                IconResourceIndex = 0,
                Arguments = arguments
            };
        }

        private static List<JumpItem> Tasks(string[] urls, string category, HashSet<string> seen)
        {
            var items = new List<JumpItem>();
            if (urls == null) return items;
            foreach (string url in urls)
            {
                try
                {
                    string path = LocalFiles.LocalPath(url);
                    string name = Path.GetFileName(path);
                    if (String.IsNullOrEmpty(name) || !seen.Add(path)) continue;
                    items.Add(CreateTask(name, path, "\"" + path + "\"", category));
                }
                catch (Exception ex)
                {
                    Trace.TraceWarning("跳过无效的任务栏文档：{0}", ex.Message);
                }
            }
            return items;
        }

        private static void OnRejected(object sender, JumpItemsRejectedEventArgs args)
        {
            for (int i = 0; i < args.RejectedItems.Count; i++)
            {
                var task = (JumpTask)args.RejectedItems[i];
                if (args.RejectionReasons[i] == JumpItemRejectionReason.RemovedByUser && task.CustomCategory != null)
                    Removed.Add(LocalFiles.Url(task.Description));
                else
                    Trace.TraceWarning("任务栏拒绝文档项：{0}", args.RejectionReasons[i]);
            }
        }
    }
}
