<div align="center">

<img src="docs/assets/logo.svg" width="84" height="84" alt="7note Logo" />

# 7note

**写字，本该如此轻盈。**

一款仅 **3.4 MB** 的原生 macOS Markdown 写作与阅读器。<br/>
秒开即写、无缝渲染 AI 公式、一键导出标准 Word / A4 PDF、直连远程 SSH 服务器文档。

<p>
  <a href="https://github.com/Z7777777ZZ/7note/releases/latest">
    <img src="https://img.shields.io/github/v/release/Z7777777ZZ/7note?style=flat-square&color=783065&label=Download" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/macOS-13%2B%20Universal-121015?style=flat-square&logo=apple&logoColor=white" alt="macOS 13+ Universal" />
  <img src="https://img.shields.io/badge/Size-~3.4%20MB-2E9E63?style=flat-square" alt="App Size ~3.4 MB" />
  <img src="https://img.shields.io/badge/Architecture-Swift%20%2B%20WKWebView-4B5563?style=flat-square" alt="Zero Electron" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square" alt="GPL-3.0 License" />
  </a>
</p>

<p>
  <strong>简体中文</strong> · <a href="README_EN.md">English</a> · <a href="https://github.com/Z7777777ZZ/7note/releases/latest">下载最新版 DMG</a> · <a href="https://github.com/Z7777777ZZ/7note/issues">反馈与建议</a>
</p>

<br/>

<img src="docs/assets/hero.png" width="92%" alt="7note Hero Showcase" />

</div>

---

## 为什么做 7note？

现代桌面 Markdown 编辑器往往捆绑完整的 Electron / Chromium 运行时，安装包动辄 `150–300 MB`、常驻内存几百 MB。而日常写作、整理 AI 生成的 Markdown 报告、或阅读服务器上的实验文档，你真正需要的是一款**打开即写、排版优雅、导出不折腾**的轻量原生工具。

**7note** 采用 **原生 Swift (AppKit) + 系统 WKWebView** 混合架构，无 Electron、无 Node 运行时、无外部二进制依赖，通用架构安装包（同时支持 Apple Silicon 与 Intel）仅 **~3.4 MB**。

---

## 核心特性

### 1. 专注写作与高效排版
- **所见即所得 / 源码秒切 (`⌘/`)**：支持标题、列表、任务清单、表格、高亮色块与代码块，退出后所有未保存草稿自动保留。
- **H1–H5 章节折叠**：悬停标题即可折叠/展开任意章节，按住 `⌥` 点击一键全折/全展，长文阅读零压力（Markdown 源码完全无损）。
- **格式刷 (`⌥⌘C` / `⌥⌘V`)**：单击涂刷一次、双击锁定连续刷格式，像 Word 一样顺手。
- **多窗口与标签撕裂**：支持拖拽标签页排序、拖出标签栏独立成新窗口，主题/字号/语言多窗口实时同步。
- **智能图文打包**：纯文本保存为单 `.md` 文件；含图片（支持自由拖拽缩放）自动整理为同名文件夹 + `assets/` 相对路径，发给任何 Markdown 软件都能直接打开。

### 2. 为 AI 写作与学术公式而生
- **离线 KaTeX 渲染**：内置完整离线 KaTeX 引擎与字体，支持 `$...$` 行内公式与 `$$...$$` 块级公式，断网秒级渲染。
- **AI 公式无缝粘贴**：直接从 Claude / ChatGPT / Gemini 复制的带公式正文，粘贴进 7note 即可自动识别并渲染为标准 LaTeX。

<div align="center">
  <img src="docs/assets/ai-latex.png" width="88%" alt="AI LaTeX Formula Rendering" />
</div>

### 3. 一键导出标准 Word (`.docx`) 与 A4 PDF
- **零依赖原生 `.docx` 导出 (`⌥⌘E`)**：原生 Swift 直接生成标准 OOXML 文档——默认 **宋体 + Times New Roman 小四、1.5 倍行距、段距统一**，映射真正的 Word 标题样式与实心圆点列表，支持 **原生可编辑 OMML 数学公式** 与图片嵌入，可选「正文首行缩进 2 字符」与「洗净彩字输出纯黑公文」。
- **A4 分页高清 PDF (`⇧⌘E`)**：白底打印级排版、自动分页、跨页重复表头、完整保留 KaTeX 公式与高清图片。

### 4. 远程 SSH 工作区（阅读 · 精修 · 实时刷新）
- **大纲常驻 + 本地/远程无缝切换**：左侧栏顶部始终保留可折叠「大纲」，下方滑块自由切换「本地草稿」与「远程 SSH」。
- **原生 OpenSSH 长连接复用**：自动读取 `~/.ssh/config`（支持密钥免密与 `ProxyJump` 跳板机），也支持在应用内添加主机并将密码加密存入 **macOS 钥匙串**。
- **远程图文与实时热更新 (Live Watch)**：自动过滤目录仅显示文件夹与 `.md`，远程相对路径图片直接预览并支持导出 Word/PDF；开启底部「自动刷新」后，服务器 Agent/脚本写入新内容时 7note 自动热更新并保持阅读位置。

<div align="center">
  <img src="docs/assets/remote-ssh.png" width="88%" alt="7note Remote SSH Workspace" />
</div>

### 5. 6 套编辑部质感主题与沉浸体验
- 内置 **书卷纸白 / 纯净白 / 青瓷浅绿 / 暗夜墨纸 / 极夜深灰 / 北欧深蓝** 6 套昼夜配对主题（`⇧⌘D` 一键昼夜切换）。
- 支持 **一键沉浸模式 (`⇧⌘F`)**、中/英文界面实时切换、应用内 **自动检查更新与一键升级重启**。

<div align="center">
  <img src="docs/assets/themes.png" width="88%" alt="7note Editorial Themes" />
</div>

---

## 下载与安装

1. 前往 [**Releases 页面**](https://github.com/Z7777777ZZ/7note/releases/latest) 下载最新的 `7note-vX.Y.Z-universal.dmg`（支持 Apple Silicon M1–M4 与 Intel Mac，需 macOS 13 及以上）。
2. 双击打开 DMG，将 `7note.app` 拖入 `Applications` 文件夹。
3. **首次打开说明**（因个人开源项目未购买 Apple Developer 公证签名）：
   - 如果 macOS 提示「无法验证开发者」或「已损坏，无法打开」，在终端执行一次以下命令即可正常打开：
     ```bash
     xattr -cr /Applications/7note.app
     ```
   - 后续版本可直接在应用内点击菜单 **「7note → 检查更新…」** 一键自动下载、校验并重启升级。

---

## 常用快捷键

| 快捷键 | 功能 | 快捷键 | 功能 |
| :--- | :--- | :--- | :--- |
| `⌘T` | 新建随手记标签 | `⌘N` | 新建独立窗口 |
| `⌘S` / `⇧⌘S` | 保存 / 另存为 | `⌘O` | 打开本地 `.md` 文件 |
| `⌥⌘E` | 导出标准 Word (`.docx`) | `⇧⌘E` | 导出 A4 分页 PDF |
| `⌘/` | 切换渲染 / 源码视图 | `⌘\` | 收起 / 展开左侧大纲栏 |
| `⌥⌘\` | 显示 / 隐藏右侧格式栏 | `⇧⌘F` | 一键沉浸专注模式 |
| `⌥⌘C` / `⌥⌘V` | 格式刷复制 / 应用格式 | `⇧⌘D` | 昼夜主题快速切换 |
| `⇧⌘L` | 插入 / 切换待办事项 | `⌘,` | 打开设置中心 |

---

## 技术架构与从源码构建

```text
7note/
├── macos/Sources/          # 原生 Swift (AppKit + WKWebView + Security + CryptoKit)
│   ├── AppDelegate.swift   # 多窗口管理、菜单栏、文件关联
│   ├── MainWindowController.swift  # 无边框窗口、localimg:// 与 remoteimg:// 协议
│   ├── WebBridge.swift     # 原生文件 I/O、智能图文打包、JS-Swift 桥接
│   ├── DocxExporter.swift  # 零依赖原生 OOXML (.docx) + OMML 公式生成器
│   ├── PdfExporter.swift   # 离屏 WebKit A4 分页 PDF 渲染器
│   ├── SSHManager.swift    # 原生 OpenSSH ControlMaster 连接池与钥匙串认证
│   └── UpdateManager.swift # GitHub Releases 自动检查、SHA-256 校验与原子更新
├── web/                    # TypeScript + Vite + Tiptap + 离线 KaTeX
└── scripts/
    ├── build.sh            # 本地快速构建 7note.app
    └── package_dmg.sh      # 构建 Universal (arm64 + x86_64) ZIP 与 DMG
```

### 本地编译（需要 macOS 13+、Xcode Command Line Tools、Node.js 18+）

```bash
git clone https://github.com/Z7777777ZZ/7note.git
cd 7note

# 构建当前架构 7note.app（输出到 build/7note.app）
./scripts/build.sh

# 或打包通用架构 Universal ZIP + DMG（同时支持 Apple Silicon & Intel）
./scripts/package_dmg.sh
```

---

## 开源协议

本项目基于 [GNU General Public License v3.0 (GPL-3.0)](LICENSE) 开源。欢迎提交 Issue 与 Pull Request，如果 7note 对你有帮助，欢迎点一颗 ⭐ Star！
