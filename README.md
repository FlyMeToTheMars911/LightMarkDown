# LightMarkDown

Windows x64 本地 Markdown 阅读器和实时编辑器。用一个窗口管理多个标签，在正文中直接排版，支持可折叠大纲、文件夹、最近文档、文件引用和离线 Mermaid 流程图。

从源码启动时双击 `start.cmd`，首次运行会构建程序并下载 WebView2 开发包。使用便携包时，解压后双击 `LightMarkDown.exe` 即可。首次启动显示[阅读指南](guide/阅读指南.md)。

## 新建和打开文档

按 `Ctrl+N` 或点击标签栏的「+」即可新建一个空白标签，光标会直接进入编辑框。也可以在左侧「文件」栏、右上角「更多」菜单或 Windows 任务栏图标的右键菜单中选择「新建」。

每篇未命名文档都是独立的内存草稿。首次按 `Ctrl+S` 选择文件名和保存位置，默认扩展名为 `.md`。优先使用左侧正在浏览的文件夹，其次使用当前文档所在的文件夹。取消保存后可以继续编辑，保存成功才会加入最近列表。未输入内容也能手动保存为空文件。

- 点击工具栏的「打开」或按 `Ctrl+O`，一次可多选。也可以把文档或文件夹拖入窗口。
- 在资源管理器中，可以右键 Markdown 文件，选择「打开方式」，指定 `LightMarkDown.exe`。程序不会主动修改 Windows 的文件关联。
- 同一 Windows 用户和会话内的后续启动会把文件交给已有窗口。重复打开同一路径会切换到已有标签。
- 按住标签标题左右拖动，松开鼠标即可调整顺序。拖到标签栏边缘会自动滚动，按 `Esc` 可取消拖动。标签列表和 `Ctrl+Tab` 会使用调整后的顺序。
- 支持本地磁盘上的 `.md`、`.markdown`、`.mdown`、`.mkd`、`.mkdn`、`.mdx` 和 `.txt`。按 Markdown 文本阅读，MDX 中的组件不会执行。编码支持 UTF-8、带 BOM 的 UTF-16，以及 UTF-8 解码失败时的 GB18030 回退。

```powershell
.\dist\LightMarkDown\LightMarkDown.exe "D:\笔记\目录.md" "D:\笔记\更新记录.md"
.\dist\LightMarkDown\LightMarkDown.exe --new
```

## 最近打开与固定文件

点击工具栏「打开」右侧的时钟，或按 `Ctrl+R`，即可查看「已固定」和「最近」。点击文件名打开，悬停可看完整路径。点击图钉切换固定状态，也可以右键标签页固定当前文件。固定项单独保留，清空最近记录不会清掉固定项。

右键 Windows 任务栏中的 LightMarkDown 图标，也可以从「应用置顶」和「最近」打开文件。应用置顶项由阅读器内的图钉管理。Windows 自己的「已固定」由系统管理。任务栏可显示的条目数量和最近记录是否可见受 Windows 设置影响。

## 编辑与保存

1. 在阅读时点击「编辑」或按 `Ctrl+E` 进入所见即所得编辑。新建文档默认进入这个模式。直接输入标题、加粗、列表、引用等 Markdown 语法即可看到排版。点击带格式的正文时保留原排版。点击任务复选框可以更改完成状态。
2. 表格可以直接在单元格里编辑。点击图片、文件引用或 Mermaid 时，当前块展开为 Markdown，原位显示效果。图表在短暂停笔后更新。嵌入文件显示的是被引用文件的内容，编辑的是引用语句。
3. 按 `Ctrl+/` 或点击「源码」可在实时编辑和完整源码之间切换，保留光标、选区和撤销记录。点击「阅读」退出编辑。切换标签时会保留草稿，撤销记录只保留在当前编辑器内。
4. 标签上的圆点和窗口标题的星号表示尚未保存。按 `Ctrl+S` 保存，或按 `Ctrl+Shift+S` 另存为并切换到新文件。内置阅读指南在保存时会让你选择其他文件名。
5. 点击「撤销本次编辑」并确认，可撤回当前标签自上次保存以来的所有修改。未命名文档会恢复为空白。操作只影响内存中的草稿，立即按 `Ctrl+Z` 可以找回刚才的修改。

原位保存沿用原编码、BOM 和换行格式。新建和另存为使用 UTF-8 无 BOM 和 LF。保存前检查磁盘文件的 SHA-256，发现其他程序改写、移动或删除了文件时保留草稿，可另存后再比较。修改仅保存在内存中，关闭文档、重新加载或正常退出时会询问如何处理未保存的内容。

### 表格编辑

- 在编辑工具栏点击「表格」，用网格选择大小，也可输入行数和列数。行数包含表头。`Ctrl+T` 可在空行快速插入两列表格，或将按制表符分隔的选区转换成表格。
- 点击单元格输入内容。浮动工具栏可以在上方、下方插入行，在左侧、右侧插入列，以及删除当前行或列。删除表头时下一行会成为表头。表格至少保留一行一列。
- `Tab` 和 `Shift+Tab` 在相邻单元格间切换，`Enter` 移至下方，`Shift+Enter` 在格内换行，`Esc` 结束单元格编辑。最后一格按 `Tab` 会自动增加一行。
- 单元格内支持 Markdown 行内格式。输入的竖线自动转义，换行保存为 `<br>`。增删行列和修改内容均可用 `Ctrl+Z` 撤销。

## 阅读与导航

左栏「大纲」按标题层级显示内容，点击箭头可以折叠。「文件」按需读取文件夹，拖动侧栏右边缘调整宽度。使用工具栏的 Aa 切换字号和正文宽度。点击图片或流程图可以放大查看。

常用按键参考 [Typora 的 Windows 快捷键](https://support.typora.io/Shortcut-Keys/)。为保持单窗口，`Ctrl+Shift+N` 与 `Ctrl+N` 都在当前窗口新建标签。按 `Ctrl+P` 可按文件名或路径查找已开标签、固定和最近文档、当前目录下的文件。用上下键选择，按 Enter 打开。

| 快捷键 | 操作 |
| --- | --- |
| Ctrl+N | 新建 Markdown 文档 |
| Ctrl+O / Ctrl+Shift+O | 打开文件 / 打开文件夹 |
| Ctrl+P / Ctrl+R | 快速打开 / 最近打开与已固定 |
| Ctrl+E | 从阅读进入实时编辑 |
| Ctrl+/ | 切换源码和实时编辑，阅读时进入源码编辑 |
| Ctrl+S / Ctrl+Shift+S | 保存 / 另存为 |
| Ctrl+Tab / Ctrl+Shift+Tab | 下一个 / 上一个标签 |
| Ctrl+W / Ctrl+Shift+T | 关闭 / 重新打开标签 |
| Ctrl+Shift+L | 显示或隐藏侧栏 |
| Ctrl+Shift+1 / 2 / 3 | 大纲 / 文档列表 / 文件树 |
| F8 / F9 / F11 | 专注模式 / 打字机模式 / 全屏 |
| Ctrl+F / Ctrl+H | 查找 / 进入编辑并查找替换 |
| Enter / Shift+Enter | 搜索框内跳到下一处 / 上一处，也可用 F3 / Shift+F3 |
| Ctrl+Shift+= / Ctrl+Shift+- / Ctrl+Shift+0 | 放大 / 缩小 / 恢复默认字号，也可用 Ctrl+滚轮调整 |
| Ctrl+, | 打开阅读设置 |
| Alt+Z | 开关自动换行，包含代码块 |
| Ctrl+U / F5 | 阅读时查看只读源文 / 重新从磁盘读取 |
| Ctrl+Shift+P | 打印或通过系统打印窗口保存 PDF |

## 编辑框快捷键

| 快捷键 | 操作 |
| --- | --- |
| Ctrl+1 至 Ctrl+6 / Ctrl+0 | 一级至六级标题 / 恢复正文 |
| Ctrl+= / Ctrl+- | 提升 / 降低标题级别 |
| Ctrl+B / Ctrl+I / Ctrl+U | 加粗 / 斜体 / 下划线 |
| Alt+Shift+5 / `Ctrl+\` | 删除线 / 清除格式 |
| Ctrl+K / Ctrl+Shift+I | 链接 / 图片 |
| Ctrl+Shift+反引号 / Ctrl+Shift+K | 行内代码 / 代码块 |
| Ctrl+Shift+Q / Ctrl+Shift+M | 引用 / 插入公式块标记，预览保留公式源码 |
| Ctrl+Shift+[ / Ctrl+Shift+] | 有序列表 / 无序列表 |
| Tab 或 Ctrl+[ / Shift+Tab 或 Ctrl+] | 增加 / 减少缩进 |
| Ctrl+T / Ctrl+Shift+Backspace | 插入表格 / 删除当前表格数据行 |
| Ctrl+L / Ctrl+E | 选中整行 / 选中当前格式范围或表格单元格 |
| Ctrl+D / Ctrl+Shift+D / Ctrl+J | 选词 / 删词 / 跳到光标或选区 |
| Ctrl+Shift+C / Ctrl+Shift+V | 复制 Markdown / 粘贴纯文本 |
| Ctrl+Z / Ctrl+Y 或 Ctrl+Shift+Z | 撤销 / 重做 |

在替换框按 Enter 替换当前项。替换文本留空即可删除匹配项。两个输入框都支持用 Ctrl+Enter 插入换行。点击「全部替换」后可用 Ctrl+Z 一次撤销。

## 链接、图片和嵌入

链接相对于所在文档解析。Markdown 文档链接在标签页中打开，支持跳转到标题。嵌入语法各占一行，以下最后两行分别展示两种等价写法。

```markdown
[安装](./手册.md#安装环境)
![架构图](./images/架构图.png)
![[片段.md]]
!INCLUDE "片段.md"
```

阅读时点击链接，实时编辑时按住 `Ctrl` 点击链接。Java、Vue、PDF、DOCX、XLSX 等常用本地附件交给 Windows 默认应用打开。尚未关联时，系统会提示选择应用。项目源码链接可包含 `:行号:列号` 或 `#L行号`，打开时会移除这些定位信息，具体编辑器不会自动跳行。程序、脚本、快捷方式、未知类型等仅在资源管理器中定位。网页链接通过系统浏览器打开。

嵌入只读取本地 Markdown，检测循环引用，最多 8 层、32 次，累计上限为 4,194,304 个 UTF-16 代码单元。无法读取某个片段时，在对应位置显示提示。远程图片需要联网，阅读含远程图片的文档会向图片地址发起请求。

使用 `mermaid` 围栏即可离线绘图。解析失败时保留源码并显示提示。

```mermaid
graph LR
    A[打开文件] --> B[浏览大纲]
    B --> C[阅读正文]
```

## 资源占用与本地数据

- 一个窗口共享一个 WebView2 控件。多选文件时只读取当前标签的正文。编辑器在第一次编辑时加载，切换标签时销毁旧编辑器并释放页面和搜索数据。后台标签保留路径、滚动位置及视图模式，有未保存修改的标签还会保留草稿。
- 实时编辑采用 CodeMirror 6 增量解析，只绘制视口附近的正文和大纲。较大文档的大纲在空闲时分批提取常规标题。超过 50,000 个单元格的表格和超过 65,536 个字符的图片语句或图表保留源码。每个视口最多展开 12 个文件引用。大文档、密集图片或复杂图表可能增加首次显示耗时。
- Mermaid 在图表接近视口或打印时加载。图片延迟解码。搜索最多同时标出前 2,000 处和当前匹配项，仍可跳转到全部匹配项。
- 阅读设置、固定文件和最近 15 个未固定文档的路径由 WebView2 保存在当前用户的 `%LOCALAPPDATA%\LightMarkDown\WebView2` 下。文件路径也会用于 Windows 任务栏跳转列表。

## 构建和分发

运行需要 Windows x64、.NET Framework 4.8 和 Microsoft Edge WebView2 Runtime。可直接复制整个 `dist\LightMarkDown` 目录，或解压 `dist\LightMarkDown-win-x64.zip`。请保留与程序同目录的 DLL、`web` 和 `guide`。

使用 Windows PowerShell 或 PowerShell 7 在项目根目录运行以下命令。先退出已运行的阅读器，避免覆盖占用中的文件。

```powershell
.\build.ps1 -Package
```

构建使用系统自带的 64 位 C# 编译器。首次构建会从 NuGet 获取 Microsoft.Web.WebView2 1.0.4314.35 并校验 SHA-256。离线构建可预先将同版本的 `microsoft.web.webview2.1.0.4314.35.nupkg` 放入 `.cache`。去掉 `-Package` 可仅构建程序目录。

前端资源随源码提供，构建 Windows 程序无需 Node。`tools\vendor.ps1` 用于重新获取并校验 markdown-it、highlight.js 和 Mermaid 的固定版本。许可文件在 `web\vendor` 和发行目录中。

修改 `editor/` 内的编辑器实现时，使用 Node.js 22 和 npm 重新生成 `web/vendor/live-editor.min.js` 及其许可文件，然后重新打包 Windows 程序。

```powershell
npm --prefix editor ci --ignore-scripts
npm --prefix editor run build
.\build.ps1 -Package
```
