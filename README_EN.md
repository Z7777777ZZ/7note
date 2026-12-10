<div align="center">

<img src="docs/assets/logo.svg" width="84" height="84" alt="7note Logo" />

# 7note

**Writing, effortlessly light.**

A **~3.4 MB** native macOS Markdown editor & reader.<br/>
Instant launch, seamless AI LaTeX rendering, one-click standard Word (`.docx`) & A4 PDF export, and native Remote SSH workspace.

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
  <a href="README.md">简体中文</a> · <strong>English</strong> · <a href="https://github.com/Z7777777ZZ/7note/releases/latest">Download Latest DMG</a> · <a href="https://github.com/Z7777777ZZ/7note/issues">Issues & Feedback</a>
</p>

<br/>

<img src="docs/assets/hero.png" width="92%" alt="7note Hero Showcase" />

</div>

---

## Why 7note?

Great writing tools each have trade-offs:

- **Typora** is clean and focused, but paid and built on a heavier Electron stack;
- **Cloud docs like Feishu / Notion** shine in everyday ergonomics (format painter, highlights, collapsible outlines, effortless sharing), yet feel heavy and closed when working with local `.md` files, AI-generated reports, or notes living on remote servers.

**7note** brings together the best of both worlds from real-world daily writing and engineering workflows: Typora's calm minimalism, the tactile conveniences of modern cloud docs, plus first-class **AI LaTeX rendering, clean Word (`.docx`) export, and native Remote SSH**—all distilled into a **~3.4 MB**, free, open-source native macOS app.

---

## Core Features

1. **Built for AI Writing — Seamless Math & Clean Word Export**
   - Offline KaTeX (`$...$` and `$$...$$`) with automatic recognition when pasting equations copied from Claude, ChatGPT, or Gemini.
   - Zero-dependency native Swift `.docx` exporter (`⌥⌘E`) that turns messy AI Markdown into clean, publication-ready Word documents (uniform typography, native Word headings & solid bullet lists, editable OMML math equations, embedded images, optional first-line indent & pure-black text mode).
2. **Native Remote SSH Workspace**
   - Always-visible Outline above a smooth Local / Remote SSH switcher.
   - Auto-discovers `~/.ssh/config` (key auth & `ProxyJump`), supports Keychain-encrypted passwords, OpenSSH `ControlMaster` connection pooling (zero overhead when unused), remote image preview & export, and **Live Watch** auto-reload when remote scripts or AI agents update a `.md` file.
3. **Radically Clean, Yet Nothing Essential Missing**
   - No bloated plugin maze—only the tools you actually use every day: WYSIWYG / Source toggle (`⌘/`), persistent drafts, `H1`–`H5` collapsible headings, Format Painter (`⌥⌘C` / `⌥⌘V`), multi-window tab tear-off, 6 editorial light/dark themes (`⇧⌘D`), Focus Mode (`⇧⌘F`), and instant Chinese/English UI toggle.
4. **Effortless Export, Asset Bundling & Sharing**
   - Pure text notes save as a single `.md`; notes with images (resizable by dragging) automatically bundle into `<Name>/<Name>.md` + relative `assets/` so sharing with Typora, Obsidian, or VS Code just works.
   - One-click share menu for standard Word (`.docx`) and print-ready A4 paginated PDF (`⇧⌘E`), plus built-in GitHub Releases auto-updater.

<div align="center">
  <img src="docs/assets/ai-latex.png" width="88%" alt="AI LaTeX Formula Rendering" />
  <br/><br/>
  <img src="docs/assets/remote-ssh.png" width="88%" alt="Remote SSH Workspace" />
  <br/><br/>
  <img src="docs/assets/themes.png" width="88%" alt="Editorial Themes" />
</div>

---

## Installation

1. Download `7note-vX.Y.Z-universal.dmg` from [**GitHub Releases**](https://github.com/Z7777777ZZ/7note/releases/latest) (macOS 13+, Apple Silicon & Intel).
2. Drag `7note.app` into `Applications`.
3. **First launch note** (unsigned open-source build):
   If macOS shows *"cannot be opened because the developer cannot be verified"*, run once in Terminal:
   ```bash
   xattr -cr /Applications/7note.app
   ```
   Future releases can be installed in one click via **7note → Check for Updates…**.

---

## Build from Source

Requires macOS 13+, Xcode Command Line Tools, and Node.js 18+:

```bash
git clone https://github.com/Z7777777ZZ/7note.git
cd 7note

# Build native app bundle (build/7note.app)
./scripts/build.sh

# Build Universal ZIP + DMG (arm64 + x86_64)
./scripts/package_dmg.sh
```

---

## License

Released under the [GNU General Public License v3.0 (GPL-3.0)](LICENSE).
