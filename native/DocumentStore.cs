using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace LightMarkDown
{
    /** 在同目录生成完整的新文件，校验版本后再替换原件。 @author Codex @date 2026-12-16 */
    internal static class DocumentStore
    {
        private const string Conflict = "文件已在外部修改、移动或删除。为保留你的编辑，请另存为其他文件。";
        private const string Exists = "目标文件已存在，请重新选择另存为的位置。";
        private const int BufferSize = 16384;
        private const char Cr = '\r', Lf = '\n';
        private static readonly object CommitLock = new object();

        /** 仅处理本地磁盘上的 Markdown 和文本文件，排除相对路径、UNC 和备用数据流。
         * @param path 目标绝对路径
         * @return 规范化的本地路径
         */
        private static string ValidatePath(string path)
        {
            const int DriveRoot = 3, DrivePrefix = 2;
            if (String.IsNullOrWhiteSpace(path) || Path.GetPathRoot(path).Length != DriveRoot ||
                !Char.IsLetter(path[0]) || path.IndexOf(':', DrivePrefix) >= 0)
                throw new IOException("请使用本地磁盘的绝对路径。");
            path = Path.GetFullPath(path);
            if (path.StartsWith(@"\\") || !LocalFiles.IsDocument(path))
                throw new IOException("只能保存 Markdown 或文本文件。");
            return path;
        }

        /** 计算包括 BOM 在内的文件版本。
         * @param stream 可定位的数据流
         * @return SHA-256 十六进制字符串
         */
        private static string Hash(Stream stream)
        {
            stream.Position = 0;
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "");
        }

        /** 获取另存为目标的当前版本。
         * @param path 已存在的本地文件
         * @return 原始字节的 SHA-256
         */
        internal static string HashFile(string path)
        {
            using (var file = File.OpenRead(ValidatePath(path))) return Hash(file);
        }

        /** 按原文的字节顺序标记选取严格编解码器，禁止自动用问号替换字符。
         * @param file 原文，另存为时传空
         * @param name 阅读器检测到的编码
         * @return 包含原 BOM 设置的编码
         */
        private static Encoding OriginalEncoding(Stream file, string name)
        {
            if (file == null) return new UTF8Encoding(false, true);
            const string Utf8 = "UTF-8", Little = "UTF-16LE", Big = "UTF-16BE", Chinese = "GB18030";
            const int ChineseCodePage = 54936;
            var header = new byte[Encoding.UTF8.GetPreamble().Length];
            file.Position = 0;
            file.Read(header, 0, header.Length);
            file.Position = 0;
            string bom = BitConverter.ToString(header);
            const string Utf8Bom = "EF-BB-BF", LittleBom = "FF-FE", BigBom = "FE-FF";
            bool little = bom.StartsWith(LittleBom, StringComparison.Ordinal);
            bool big = bom.StartsWith(BigBom, StringComparison.Ordinal);
            name = (name ?? "").ToUpperInvariant();
            if (little || big)
            {
                if (name == (little ? Little : Big)) return new UnicodeEncoding(big, true, true);
            }
            else if (name == Utf8) return new UTF8Encoding(bom == Utf8Bom, true);
            else if (name == Chinese && bom != Utf8Bom)
                return Encoding.GetEncoding(ChineseCodePage, EncoderFallback.ExceptionFallback,
                    DecoderFallback.ExceptionFallback);
            throw new IOException("原文件的编码或字节顺序标记不匹配，请另存为 UTF-8 文件。");
        }

        /** 分块识别行尾。最后一次显式刷新解码器，防止截断的 UTF-16 等字节序列被忽略。
         * @param file 原文数据流
         * @param encoding 严格编解码器
         * @return 原文中的逐行分隔符
         */
        private static IEnumerable<string> LineEndings(Stream file, Encoding encoding)
        {
            const int Eof = 0;
            var decoder = encoding.GetDecoder();
            byte[] bytes = new byte[BufferSize];
            char[] chars = new char[encoding.GetMaxCharCount(BufferSize)];
            bool pendingCr = false;
            int size;
            do
            {
                size = file.Read(bytes, 0, bytes.Length);
                int count = decoder.GetChars(bytes, 0, size, chars, 0, size == Eof);
                for (int i = 0; i < count; i++)
                {
                    if (pendingCr) yield return chars[i] == Lf ? "\r\n" : "\r";
                    else if (chars[i] == Lf) yield return "\n";
                    pendingCr = chars[i] == Cr;
                }
            } while (size != Eof);
            if (pendingCr) yield return "\r";
        }

        /** 逐行沿用原文件的换行符，新增行沿用最后一个换行符。完整读取原文以验证解码无损。
         * @param original 原文，另存为时传空
         * @param target 临时文件
         * @param text 编辑器中的 LF 文本
         * @param name 原始编码
         * @return 完成写入，不关闭传入的流
         */
        private static void WriteText(Stream original, Stream target, string text, string name)
        {
            const int End = -1;
            Encoding encoding = OriginalEncoding(original, name);
            using (var writer = new StreamWriter(target, encoding, BufferSize, true))
            {
                if (original == null) { writer.Write(text); return; }
                string ending = "\n";
                int start = 0, split = text.IndexOf(Lf);
                foreach (string lineEnd in LineEndings(original, encoding))
                {
                    if (split == End) continue;
                    ending = lineEnd;
                    writer.Write(text.Substring(start, split - start));
                    writer.Write(ending);
                    start = split + 1;
                    split = text.IndexOf(Lf, start);
                }
                writer.Write(text.Substring(start).Replace("\n", ending));
            }
        }

        /** 仅在磁盘版本一致时提交，另存为和新建统一使用无 BOM 的 UTF-8。
         * @param path 本地绝对路径
         * @param text 换行统一为 LF 的编辑器全文
         * @param expectedHash 打开时的原始字节 SHA-256，仅新建时传空字符串
         * @param encoding 打开时识别的编码
         * @param asCopy 是否另存为
         * @return 新文件的原始字节 SHA-256
         */
        internal static string Save(string path, string text, string expectedHash, string encoding, bool asCopy = false)
        {
            path = ValidatePath(path);
            if (text == null || expectedHash == null) throw new IOException("保存内容或文件版本缺失。");
            bool create = expectedHash == String.Empty;
            string temp = Path.Combine(Path.GetDirectoryName(path), Path.GetRandomFileName() + ".tmp");
            bool created = false;
            try
            {
                if (create && File.Exists(path)) throw new IOException(Exists);
                string result;
                using (var original = create ? null : File.OpenRead(path))
                using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None))
                {
                    created = true;
                    if (!create && !String.Equals(Hash(original), expectedHash, StringComparison.OrdinalIgnoreCase))
                        throw new IOException(Conflict);
                    WriteText(asCopy ? null : original, output, text, encoding);
                    output.Flush(true);
                    result = Hash(output);
                }
                // 散列期间用只读共享句柄阻止改名。释放它后仍保持禁止并发写入的句柄，允许原子替换。
                lock (CommitLock)
                {
                    if (create) File.Move(temp, path);
                    else using (new FileStream(path, FileMode.Open, FileAccess.Read,
                        FileShare.Read | FileShare.Delete))
                    {
                        if (!String.Equals(HashFile(path), expectedHash, StringComparison.OrdinalIgnoreCase))
                            throw new IOException(Conflict);
                        File.Replace(temp, path, null);
                    }
                }
                created = false;
                return result;
            }
            catch (FileNotFoundException ex) { throw new IOException(Conflict, ex); }
            catch (DirectoryNotFoundException ex) { throw new IOException(Conflict, ex); }
            catch (UnauthorizedAccessException ex) { throw new IOException("文件只读或没有写入权限，请另存为。", ex); }
            catch (DecoderFallbackException ex) { throw new IOException("原文件有无法解码的字节，请检查内容后另存为。", ex); }
            catch (EncoderFallbackException ex) { throw new IOException("当前编码无法保存部分字符，请另存为 UTF-8。", ex); }
            finally
            {
                if (created) File.Delete(temp);
            }
        }
    }
}
