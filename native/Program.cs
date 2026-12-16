using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

namespace LightMarkDown
{
    /** 同一用户和桌面会话只保留一个阅读窗口。 @author Codex @date 2026-12-15 */
    internal static class Program
    {
        private const int TimeoutMs = 10000;
        private const int PipeBuffer = 4096;
        private const byte Accepted = 1;
        private const char Separator = '\0';

        [DllImport("kernel32.dll")]
        private static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint processId);

        [DllImport("user32.dll")]
        private static extern bool AllowSetForegroundWindow(uint processId);

        [STAThread]
        private static void Main(string[] args)
        {
            try
            {
                string[] paths = Array.ConvertAll(args, arg =>
                    arg == LocalFiles.NewDocumentArgument ? arg : Path.GetFullPath(arg));
                SecurityIdentifier user;
                using (WindowsIdentity identity = WindowsIdentity.GetCurrent())
                    user = identity.User;
                string name = "LightMarkDown." + user.Value + "." + Process.GetCurrentProcess().SessionId;
                using (var mutex = new Mutex(false, @"Local\" + name))
                {
                    bool primary;
                    try { primary = mutex.WaitOne(0); }
                    catch (AbandonedMutexException) { primary = true; }
                    if (!primary)
                    {
                        var delivery = Task.Run(() => Forward(name, paths));
                        if (!delivery.Wait(TimeoutMs))
                            throw new TimeoutException("已有窗口未响应，请稍后重试。");
                        return;
                    }

                    try
                    {
                        Application.EnableVisualStyles();
                        Application.SetCompatibleTextRenderingDefault(false);
                        JumpLists.Initialize();
                        var security = new PipeSecurity();
                        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null),
                            PipeAccessRights.FullControl, AccessControlType.Deny));
                        security.AddAccessRule(new PipeAccessRule(user, PipeAccessRights.FullControl, AccessControlType.Allow));
                        using (var window = new ReaderWindow(paths))
                        {
                            window.Shown += delegate { Listen(window, name, security); };
                            Application.Run(window);
                        }
                    }
                    finally { mutex.ReleaseMutex(); }
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show(ex.GetBaseException().Message, "LightMarkDown 启动失败",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private static void Forward(string name, string[] paths)
        {
            using (var pipe = new NamedPipeClientStream(".", name, PipeDirection.InOut,
                PipeOptions.None, TokenImpersonationLevel.Identification))
            {
                pipe.Connect(TimeoutMs);
                uint processId;
                if (GetNamedPipeServerProcessId(pipe.SafePipeHandle, out processId))
                    AllowSetForegroundWindow(processId);
                // Windows 文件名不含 NUL 和换行，空行表示仅唤起窗口。
                byte[] payload = Encoding.UTF8.GetBytes(string.Join(Separator.ToString(), paths) + "\n");
                pipe.Write(payload, 0, payload.Length);
                if (pipe.ReadByte() != Accepted)
                    throw new IOException("未能将文件传给已有窗口。");
            }
        }

        private static async void Listen(ReaderWindow window, string name, PipeSecurity security)
        {
            try
            {
                while (!window.IsDisposed)
                {
                    using (var pipe = new NamedPipeServerStream(name, PipeDirection.InOut, 1,
                        PipeTransmissionMode.Byte, PipeOptions.Asynchronous, PipeBuffer, PipeBuffer, security))
                    {
                        try
                        {
                            await pipe.WaitForConnectionAsync();
                            using (var reader = new StreamReader(pipe, Encoding.UTF8, false))
                            {
                                var line = reader.ReadLineAsync();
                                if (await Task.WhenAny(line, Task.Delay(TimeoutMs)) != line) continue;
                                string request = await line;
                                if (request == null || window.IsDisposed) continue;
                                // Shown 事件及 await 的延续均在 WinForms UI 线程上执行。
                                window.ReceiveFiles(request.Split(new[] { Separator }, StringSplitOptions.RemoveEmptyEntries));
                                pipe.WriteByte(Accepted);
                            }
                        }
                        catch (IOException) { /* 客户端提前退出，继续接收下一个请求。 */ }
                    }
                }
            }
            catch (Exception ex)
            {
                if (!window.IsDisposed)
                    MessageBox.Show(window, ex.Message, "LightMarkDown 无法接收其他窗口的文件",
                        MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }
    }
}
