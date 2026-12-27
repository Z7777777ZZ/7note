import 'katex/dist/katex.min.css';
import './style.css';
import { isNativeApp, nativeBridge } from './bridge';
import { MarkdownEditor } from './editor';
import { applyDomTranslations, translate } from './i18n';
import { resolveTheme, THEMES } from './themes';
import type {
  AppLanguage,
  AppSettingsInfo,
  CopiedFormat,
  EditorFontSize,
  EditorViewMode,
  EditorWidth,
  NativeCommand,
  NoteTab,
  OutlineItem,
  PersistedSession,
  SSHDirEntry,
  SSHHostInfo,
  ThemeId,
  UpdateCheckResult,
} from './types';

const WELCOME_MD = `# 欢迎使用 7note

一款轻量化、专注写作的 macOS Markdown 随手记。打开即写，多标签随开随记，退出后草稿自动保留。

## 常用快捷语法

- 输入 \`# \`、\`## \` 快速创建标题
- 输入 \`- \` 或 \`1. \` 创建列表，输入 \`[ ] \` 创建待办事项
- 输入 \`> \` 创建引用块，输入 \`\`\` 加语言名创建代码块
- 支持 \`**加粗**\`、\`*斜体*\`、\`~~删除线~~\`、\`\` \`行内代码\` \`\` 与 Markdown 表格

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| \`⌘T\` | 新建空白随手记草稿 |
| \`⌘S\` | 保存为本地 \`.md\` 文件 |
| \`⌘/\` | 切换「渲染 / 源码」视图 |
| \`⌘\\\` | 收起或展开左侧大纲栏 |
| \`⌘F\` | 文内查找 |
`;

const TEXT_COLORS = [
  { label: '默认颜色', value: null },
  { label: '柔灰', value: '#8E918F' },
  { label: '晴蓝', value: '#3B82F6' },
  { label: '翠绿', value: '#22A06B' },
  { label: '暖橙', value: '#E67E22' },
  { label: '朱红', value: '#E5484D' },
  { label: '紫罗兰', value: '#9B72CB' },
  { label: '玫粉', value: '#E04F9E' },
];

const BG_COLORS = [
  { label: '无背景色', value: null },
  { label: '柠檬黄', value: 'rgba(251, 188, 4, 0.28)' },
  { label: '天空蓝', value: 'rgba(66, 133, 244, 0.22)' },
  { label: '薄荷绿', value: 'rgba(52, 168, 83, 0.22)' },
  { label: '珊瑚红', value: 'rgba(234, 67, 53, 0.20)' },
  { label: '淡丁香', value: 'rgba(161, 66, 244, 0.20)' },
  { label: '暖杏橙', value: 'rgba(250, 123, 23, 0.22)' },
  { label: '柔云灰', value: 'rgba(154, 160, 166, 0.24)' },
];

const ICON_FILE = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" class="tab-file-icon"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;
const ICON_CLOSE = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

class SevenNoteApp {
  private tabs: NoteTab[] = [];
  private activeTabId = '';
  private sidebarOpen = true;
  private formatBarOpen = true;
  private immersiveMode = false;
  private preImmersiveState: { sidebarOpen: boolean; formatBarOpen: boolean } | null = null;
  private outlineCollapsed = false;
  private filesCollapsed = false;
  private collapsedOutlineKeys = new Set<string>();
  private theme: ThemeId = 'editorial-light';
  private themePopoverOpen = false;
  private exportPopoverOpen = false;
  private settingsOpen = false;
  private fontSize: EditorFontSize = 'standard';
  private editorWidth: EditorWidth = 'standard';
  private autoSaveFiles = false;
  private docxFirstLineIndent = false;
  private docxStripColors = false;
  private language: AppLanguage = 'zh';
  private activeSettingsTab = 'appearance';
  private nativeSettings: AppSettingsInfo | null = null;
  private viewMode: EditorViewMode = 'render';
  private formatPainterMode: 'off' | 'single' | 'locked' = 'off';
  private copiedFormat: CopiedFormat | null = null;
  private tabFoldedHeadings = new Map<string, number[]>();
  private findOpen = false;
  private findIndex = 0;
  private activeOutlineId = '';

  // Remote SSH state
  private sidebarSource: 'local' | 'remote' = 'local';
  private sshHosts: SSHHostInfo[] = [];
  private activeSshHostId: string | null = null;
  private activeSshDir = '~';
  private sshEntries: SSHDirEntry[] = [];
  private sshPopoverOpen = false;
  private sshModalMode: 'none' | 'add' | 'password' = 'none';
  private pendingPwHostId: string | null = null;
  private sshLoadingDir = false;
  private liveWatchTabs = new Set<string>();
  private liveWatchTimer: number | null = null;
  private liveWatchPolling = false;

  // Auto-update state
  private pendingUpdate: UpdateCheckResult | null = null;
  private updateModalOpen = false;
  private updateDownloading = false;

  private mdEditor: MarkdownEditor;
  private saveSessionTimer: number | null = null;
  private autoSaveFileTimer: number | null = null;
  private uiRefreshTimer: number | null = null;
  private toastTimer: number | null = null;

  // DOM elements
  private elTitlebar = document.getElementById('titlebar')!;
  private elTabsStrip = document.getElementById('tabs-strip')!;
  private elSidebar = document.getElementById('sidebar')!;
  private elCanvas = document.getElementById('canvas')!;
  private elOutlineList = document.getElementById('outline-list')!;
  private elFilesList = document.getElementById('files-list')!;
  private elBtnToggleOutline = document.getElementById('btn-toggle-outline')!;
  private elBtnToggleFiles = document.getElementById('btn-toggle-files')!;
  private elFilesCount = document.getElementById('files-count')!;
  private elEditorScroll = document.getElementById('editor-scroll')!;
  private elEditorMount = document.getElementById('editor-mount')!;
  private elSourceEditor = document.getElementById('source-editor') as HTMLTextAreaElement;
  private elFindBar = document.getElementById('find-bar')!;
  private elFindInput = document.getElementById('find-input') as HTMLInputElement;
  private elFindCount = document.getElementById('find-count')!;
  private elTableBar = document.getElementById('table-bar')!;
  private elBtnTableResetWidths = document.getElementById('btn-table-reset-widths')!;
  private elStatusDot = document.getElementById('status-dot')!;
  private elStatusPath = document.getElementById('status-path')!;
  private elStatusWords = document.getElementById('status-words')!;
  private elBtnSidebar = document.getElementById('btn-sidebar')!;
  private elBtnSidebarPeek = document.getElementById('btn-sidebar-peek')!;
  private elBtnFocusMode = document.getElementById('btn-focus-mode')!;
  private elBtnExport = document.getElementById('btn-export') as HTMLButtonElement;
  private elExportPopover = document.getElementById('export-popover')!;
  private elBtnFormatPainter = document.getElementById('btn-format-painter') as HTMLButtonElement;
  private elBtnPanelFormatPainter = document.getElementById('btn-panel-format-painter') as HTMLButtonElement;
  private elPanelFormatPainterLabel = document.getElementById('panel-format-painter-label')!;
  private elBtnFormatBar = document.getElementById('btn-format-bar')!;
  private elFormatBar = document.getElementById('format-bar')!;
  private elTextColorGrid = document.getElementById('text-color-grid')!;
  private elBgColorGrid = document.getElementById('bg-color-grid')!;
  private elBtnFind = document.getElementById('btn-find')!;
  private elBtnTheme = document.getElementById('btn-theme')!;
  private elBtnSettings = document.getElementById('btn-settings')!;
  private elThemePopover = document.getElementById('theme-popover')!;
  private elThemeGrid = document.getElementById('theme-grid')!;
  private elSettingsOverlay = document.getElementById('settings-overlay')!;
  private elSettingsThemeGrid = document.getElementById('settings-theme-grid')!;
  private elSettingsPanelTitle = document.getElementById('settings-panel-title')!;
  private elSettingNotesDir = document.getElementById('setting-notes-dir')!;
  private elSettingPdfDir = document.getElementById('setting-pdf-dir')!;
  private elSettingDocxDir = document.getElementById('setting-docx-dir')!;
  private elSettingDefaultDesc = document.getElementById('setting-default-app-desc')!;
  private elSettingDefaultBadge = document.getElementById('setting-default-badge')!;
  private elBtnSetDefaultApp = document.getElementById('btn-set-default-app') as HTMLButtonElement;
  private elToggleFormatBar = document.getElementById('toggle-format-bar') as HTMLInputElement;
  private elToggleAutoSave = document.getElementById('toggle-autosave') as HTMLInputElement;
  private elToggleDocxIndent = document.getElementById('toggle-docx-indent') as HTMLInputElement;
  private elToggleDocxStripColors = document.getElementById('toggle-docx-strip-colors') as HTMLInputElement;
  private elAboutVersion = document.getElementById('about-version')!;
  private elBrandVersion = document.getElementById('brand-version')!;
  private elTabDragGhost = document.getElementById('tab-drag-ghost')!;
  private elTabDragTitle = document.getElementById('tab-drag-title')!;
  private elTabDragHint = document.getElementById('tab-drag-hint')!;
  private elTabContextMenu = document.getElementById('tab-context-menu')!;
  private elCtxDetachTab = document.getElementById('ctx-detach-tab') as HTMLButtonElement;
  private elCtxCloseOthers = document.getElementById('ctx-close-others') as HTMLButtonElement;
  private contextMenuTabId: string | null = null;
  private elToast = document.getElementById('toast')!;
  private elToastText = document.getElementById('toast-text')!;
  private elToastAction = document.getElementById('toast-action') as HTMLButtonElement;
  private elModeRender = document.getElementById('mode-render')!;
  private elModeSource = document.getElementById('mode-source')!;

  // Remote SSH DOM elements
  private elSegSidebarSource = document.getElementById('seg-sidebar-source')!;
  private elLocalFilesPane = document.getElementById('local-files-pane')!;
  private elRemoteFilesPane = document.getElementById('remote-files-pane')!;
  private elBtnSshHostPicker = document.getElementById('btn-ssh-host-picker') as HTMLButtonElement;
  private elSshHostLed = document.getElementById('ssh-host-led')!;
  private elSshHostLabel = document.getElementById('ssh-host-label')!;
  private elBtnSshRefresh = document.getElementById('btn-ssh-refresh') as HTMLButtonElement;
  private elBtnSshAdd = document.getElementById('btn-ssh-add') as HTMLButtonElement;
  private elSshPinsRow = document.getElementById('ssh-pins-row')!;
  private elSshPathBar = document.getElementById('ssh-path-bar')!;
  private elBtnSshUp = document.getElementById('btn-ssh-up') as HTMLButtonElement;
  private elSshCurPath = document.getElementById('ssh-cur-path')!;
  private elBtnSshPinCur = document.getElementById('btn-ssh-pin-cur') as HTMLButtonElement;
  private elBtnSshNewMd = document.getElementById('btn-ssh-new-md') as HTMLButtonElement;
  private elSshTreeList = document.getElementById('ssh-tree-list')!;
  private elSshHostPopover = document.getElementById('ssh-host-popover')!;
  private elSshHostsList = document.getElementById('ssh-hosts-list')!;
  private elBtnSshPopAdd = document.getElementById('btn-ssh-pop-add') as HTMLButtonElement;
  private elSshModalOverlay = document.getElementById('ssh-modal-overlay')!;
  private elSshModalTitle = document.getElementById('ssh-modal-title')!;
  private elSshAddForm = document.getElementById('ssh-add-form') as HTMLFormElement;
  private elSshInAlias = document.getElementById('ssh-in-alias') as HTMLInputElement;
  private elSshInPort = document.getElementById('ssh-in-port') as HTMLInputElement;
  private elSshInHost = document.getElementById('ssh-in-host') as HTMLInputElement;
  private elSshInUser = document.getElementById('ssh-in-user') as HTMLInputElement;
  private elSshInJump = document.getElementById('ssh-in-jump') as HTMLInputElement;
  private elSshInDir = document.getElementById('ssh-in-dir') as HTMLInputElement;
  private elSshInKey = document.getElementById('ssh-in-key') as HTMLInputElement;
  private elSshInPw = document.getElementById('ssh-in-pw') as HTMLInputElement;
  private elSshPwForm = document.getElementById('ssh-pw-form') as HTMLFormElement;
  private elSshPwDesc = document.getElementById('ssh-pw-desc')!;
  private elSshPwInput = document.getElementById('ssh-pw-input') as HTMLInputElement;
  private elSshPwSave = document.getElementById('ssh-pw-save') as HTMLInputElement;
  private elBtnLiveWatch = document.getElementById('btn-live-watch') as HTMLButtonElement;
  private elLiveWatchLabel = document.getElementById('live-watch-label')!;
  private elBtnCheckUpdates = document.getElementById('btn-check-updates') as HTMLButtonElement;
  private elUpdateModalOverlay = document.getElementById('update-modal-overlay')!;
  private elUpdateCurVer = document.getElementById('update-cur-ver')!;
  private elUpdateNewVer = document.getElementById('update-new-ver')!;
  private elUpdateNotes = document.getElementById('update-notes')!;
  private elUpdateProgressWrap = document.getElementById('update-progress-wrap')!;
  private elUpdateProgressBar = document.getElementById('update-progress-bar')!;
  private elUpdateProgressText = document.getElementById('update-progress-text')!;
  private elBtnUpdateInstall = document.getElementById('btn-update-install') as HTMLButtonElement;
  private elBtnUpdateLater = document.getElementById('btn-update-later') as HTMLButtonElement;

  constructor() {
    if (isNativeApp()) {
      document.body.classList.add('is-native');
    }

    this.mdEditor = new MarkdownEditor({
      element: this.elEditorMount,
      onUpdate: () => {
        this.handleContentChanged();
        this.updateFormatBarState();
      },
      onSelectionUpdate: () => {
        this.updateTableBar();
        this.updateFormatBarState();
      },
      onOpenLink: (url) => void this.handleOpenLink(url),
    });

    this.buildFormatSwatches();
    this.buildThemePicker();
    this.bindEvents();
    this.bindNativeCommands();
    void this.init();
  }

  private async init(): Promise<void> {
    const session = await nativeBridge.loadSession();

    if (session) {
      if (typeof session.sidebarOpen === 'boolean') this.sidebarOpen = session.sidebarOpen;
      this.formatBarOpen = session.formatBarOpen ?? true;
      this.immersiveMode = Boolean(session.immersiveMode);
      this.outlineCollapsed = Boolean(session.outlineCollapsed);
      this.filesCollapsed = Boolean(session.filesCollapsed);
      this.theme = resolveTheme(session.theme).id;
      this.fontSize = session.fontSize ?? 'standard';
      this.editorWidth = session.editorWidth ?? 'standard';
      this.autoSaveFiles = Boolean(session.autoSaveFiles);
      this.docxFirstLineIndent = Boolean(session.docxFirstLineIndent);
      this.docxStripColors = Boolean(session.docxStripColors);
      this.language = session.language === 'en' ? 'en' : 'zh';
    } else {
      const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
      this.theme = prefersDark ? 'editorial-dark' : 'editorial-light';
    }

    if (session?.freshWindow) {
      const freshTab = this.createDraftTab();
      this.tabs = [freshTab];
      this.activeTabId = freshTab.id;
    } else if (session?.tabs && session.tabs.length > 0) {
      this.tabs = [];
      for (const savedTab of session.tabs) {
        let content = savedTab.content;
        let savedContent = savedTab.savedContent;

        // Refresh clean on-disk files so external edits stay in sync
        if (savedTab.filePath && savedTab.content === savedTab.savedContent) {
          const disk = await nativeBridge.readFile(savedTab.filePath);
          if (disk) {
            content = disk.content;
            savedContent = disk.content;
          }
        }

        const cleanTitle =
          savedTab.isDraft && /^未命名草稿\s+\d+$/.test(savedTab.title) ? '未命名草稿' : savedTab.title;

        this.tabs.push({
          id: savedTab.id,
          title: cleanTitle,
          filePath: savedTab.filePath,
          content,
          savedContent,
          isDraft: savedTab.isDraft,
          scrollTop: 0,
          remote: savedTab.remote ?? null,
        });
      }

      const validActive = this.tabs.some((t) => t.id === session.activeTabId)
        ? session.activeTabId!
        : this.tabs[0].id;
      this.activeTabId = validActive;
    } else {
      const welcomeTab = this.createDraftTab(WELCOME_MD, '未命名草稿');
      welcomeTab.savedContent = WELCOME_MD;
      this.tabs = [welcomeTab];
      this.activeTabId = welcomeTab.id;
    }

    this.applyTheme(this.theme);
    this.applyLanguage();
    this.applyTypographySettings();
    this.applySidebarState();
    this.applySectionStates();
    this.applyFormatBarState();
    this.applyImmersiveState();
    this.loadActiveTabIntoEditor();
    this.renderChrome();
    this.startLiveWatchLoop();
    void this.refreshNativeSettings();
    this.scheduleSilentUpdateCheck();
    nativeBridge.notifyReady();
  }

  private getActiveTab(): NoteTab {
    return this.tabs.find((t) => t.id === this.activeTabId) || this.tabs[0];
  }

  private isDirty(tab: NoteTab): boolean {
    if (tab.isDraft) {
      return tab.content.trim().length > 0 && tab.content !== tab.savedContent;
    }
    return tab.content !== tab.savedContent;
  }

  private createDraftTab(initialContent = '', customTitle?: string): NoteTab {
    return {
      id: `tab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title: customTitle ?? '未命名草稿',
      filePath: null,
      content: initialContent,
      savedContent: '',
      isDraft: true,
      scrollTop: 0,
    };
  }

  private syncActiveTabContentFromEditor(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    if (this.viewMode === 'render') {
      tab.content = this.mdEditor.getMarkdown();
      this.tabFoldedHeadings.set(tab.id, this.mdEditor.getFoldedHeadingIndices());
    } else {
      tab.content = this.elSourceEditor.value;
    }
    tab.scrollTop = this.elEditorScroll.scrollTop;
  }

  private dirOf(filePath: string | null): string | null {
    if (!filePath) return null;
    const idx = filePath.lastIndexOf('/');
    return idx > 0 ? filePath.slice(0, idx) : null;
  }

  private loadActiveTabIntoEditor(): void {
    const tab = this.getActiveTab();
    if (!tab) return;

    this.mdEditor.setRemoteHost(tab.remote?.hostId ?? null);
    this.mdEditor.setBaseDir(this.dirOf(tab.remote ? tab.remote.remotePath : tab.filePath));

    if (this.viewMode === 'render') {
      this.elSourceEditor.classList.add('hidden');
      this.elEditorMount.classList.remove('hidden');
      this.mdEditor.setMarkdown(tab.content);
      const savedFolds = this.tabFoldedHeadings.get(tab.id);
      if (savedFolds && savedFolds.length > 0) {
        this.mdEditor.setFoldedHeadingIndices(savedFolds);
      }
    } else {
      this.elEditorMount.classList.add('hidden');
      this.elSourceEditor.classList.remove('hidden');
      this.elSourceEditor.value = tab.content;
      this.autoResizeSourceEditor();
    }

    this.elEditorScroll.scrollTop = tab.scrollTop;
    this.updateOutline();
    this.updateStatusBar();
    this.updateLiveWatchUI();
    this.updateTableBar();
    this.applyFormatBarState();
    this.updateFormatBarState();

    if (this.findOpen && this.elFindInput.value) {
      this.runSearch(0);
    }
  }

  private handleContentChanged(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    tab.content = this.viewMode === 'render' ? this.mdEditor.getMarkdown() : this.elSourceEditor.value;

    // Auto-derive friendly title for drafts from first H1 if user wrote one
    if (tab.isDraft && !tab.filePath) {
      const h1 = tab.content.match(/^#\s+(.+)$/m)?.[1]?.trim();
      if (h1 && h1.length > 0 && h1.length <= 40) {
        tab.title = h1;
      }
    }

    if (this.uiRefreshTimer) window.clearTimeout(this.uiRefreshTimer);
    this.uiRefreshTimer = window.setTimeout(() => {
      this.renderTabs();
      this.renderSidebarFiles();
      this.updateOutline();
      this.updateStatusBar();
    }, 120);

    this.scheduleSaveSession();

    if (this.autoSaveFiles && tab.filePath && !tab.isDraft) {
      this.scheduleAutoSaveFile(tab.id);
    }
  }

  private scheduleAutoSaveFile(tabId: string): void {
    if (this.autoSaveFileTimer) window.clearTimeout(this.autoSaveFileTimer);
    this.autoSaveFileTimer = window.setTimeout(() => {
      const target = this.tabs.find((t) => t.id === tabId);
      if (!target || !target.filePath || target.isDraft || !this.isDirty(target)) return;
      if (target.id === this.activeTabId) {
        this.syncActiveTabContentFromEditor();
      }
      void this.saveTab(target, false);
    }, 1500);
  }

  private scheduleSaveSession(): void {
    if (this.saveSessionTimer) window.clearTimeout(this.saveSessionTimer);
    this.saveSessionTimer = window.setTimeout(() => {
      void this.persistSessionNow();
    }, 500);
  }

  private async persistSessionNow(): Promise<void> {
    this.syncActiveTabContentFromEditor();
    const session: PersistedSession = {
      activeTabId: this.activeTabId,
      sidebarOpen: this.sidebarOpen,
      formatBarOpen: this.formatBarOpen,
      immersiveMode: this.immersiveMode,
      outlineCollapsed: this.outlineCollapsed,
      filesCollapsed: this.filesCollapsed,
      theme: this.theme,
      fontSize: this.fontSize,
      editorWidth: this.editorWidth,
      autoSaveFiles: this.autoSaveFiles,
      docxFirstLineIndent: this.docxFirstLineIndent,
      docxStripColors: this.docxStripColors,
      language: this.language,
      tabs: this.tabs.map((t) => ({
        id: t.id,
        title: t.title,
        filePath: t.filePath,
        content: t.content,
        savedContent: t.savedContent,
        isDraft: t.isDraft,
        remote: t.remote ?? null,
      })),
    };
    await nativeBridge.saveSession(session);
  }

  // ==================== Tab Operations ====================

  newTab(): void {
    this.syncActiveTabContentFromEditor();
    const tab = this.createDraftTab();
    this.tabs.push(tab);
    this.activeTabId = tab.id;
    this.loadActiveTabIntoEditor();
    this.renderChrome();
    this.focusEditor();
    this.scheduleSaveSession();
  }

  selectTab(id: string): void {
    if (id === this.activeTabId) return;
    this.syncActiveTabContentFromEditor();
    this.activeTabId = id;
    this.activeOutlineId = '';
    this.collapsedOutlineKeys.clear();
    this.loadActiveTabIntoEditor();
    this.renderChrome();
    if (this.sidebarSource === 'remote') this.renderSshTree();
    this.scheduleSaveSession();
  }

  async closeTab(id?: string): Promise<void> {
    const targetId = id ?? this.activeTabId;
    const idx = this.tabs.findIndex((t) => t.id === targetId);
    if (idx === -1) return;

    if (targetId === this.activeTabId) {
      this.syncActiveTabContentFromEditor();
    }
    const tab = this.tabs[idx];

    if (this.isDirty(tab)) {
      const choice = await nativeBridge.confirmCloseUnsaved(tab.title);
      if (choice === 'cancel') return;
      if (choice === 'save') {
        const ok = await this.saveTab(tab, false);
        if (!ok) return;
      }
    }

    this.liveWatchTabs.delete(targetId);
    this.tabs.splice(idx, 1);
    if (this.tabs.length === 0) {
      const windowCount = await nativeBridge.getWindowCount();
      if (windowCount > 1) {
        nativeBridge.closeWindow();
        return;
      }
      const fresh = this.createDraftTab();
      this.tabs.push(fresh);
      this.activeTabId = fresh.id;
    } else if (targetId === this.activeTabId) {
      this.activeTabId = this.tabs[Math.max(0, idx - 1)].id;
    }

    this.loadActiveTabIntoEditor();
    this.renderChrome();
    if (this.sidebarSource === 'remote') this.renderSshTree();
    this.scheduleSaveSession();
  }

  detachTabToNewWindow(id: string): void {
    if (this.tabs.length <= 1) return;
    const idx = this.tabs.findIndex((t) => t.id === id);
    if (idx === -1) return;

    this.syncActiveTabContentFromEditor();
    const [tab] = this.tabs.splice(idx, 1);

    if (tab.id === this.activeTabId) {
      this.activeTabId = this.tabs[Math.max(0, idx - 1)].id;
    }

    this.loadActiveTabIntoEditor();
    this.renderChrome();
    void this.persistSessionNow();

    nativeBridge.detachTab({
      id: tab.id,
      title: tab.title,
      filePath: tab.filePath,
      content: tab.content,
      savedContent: tab.savedContent,
      isDraft: tab.isDraft,
      remote: tab.remote ?? null,
    });
  }

  private async closeOtherTabs(keepId: string): Promise<void> {
    const others = this.tabs.filter((t) => t.id !== keepId).map((t) => t.id);
    for (const id of others) {
      await this.closeTab(id);
    }
  }

  async saveActiveTab(forceSaveAs = false): Promise<boolean> {
    this.syncActiveTabContentFromEditor();
    const tab = this.getActiveTab();
    return this.saveTab(tab, forceSaveAs);
  }

  private async saveTab(tab: NoteTab, forceSaveAs: boolean): Promise<boolean> {
    if (tab.remote && !forceSaveAs) {
      return this.saveRemoteTab(tab, false);
    }

    const suggestedName = tab.title.endsWith('.md') ? tab.title : `${tab.title}.md`;
    const result = await nativeBridge.saveFile({
      filePath: tab.filePath,
      suggestedName,
      content: tab.content,
      forceSaveAs,
    });

    if (!result.saved) return false;

    const contentRewritten = typeof result.content === 'string' && result.content !== tab.content;
    if (result.filePath) {
      tab.filePath = result.filePath;
      tab.title = result.title || result.filePath.split('/').pop() || tab.title;
      tab.isDraft = false;
    }
    if (typeof result.content === 'string') {
      tab.content = result.content;
    }
    tab.savedContent = tab.content;

    if (tab.id === this.activeTabId) {
      this.mdEditor.setBaseDir(this.dirOf(tab.filePath));
      if (contentRewritten) {
        const scrollTop = this.elEditorScroll.scrollTop;
        this.loadActiveTabIntoEditor();
        this.elEditorScroll.scrollTop = scrollTop;
      }
    }

    this.renderChrome();
    this.updateStatusBar();
    this.scheduleSaveSession();
    return true;
  }

  async exportActiveTabPdf(): Promise<void> {
    this.syncActiveTabContentFromEditor();
    const tab = this.getActiveTab();
    if (!tab) return;

    // Ensure rendered DOM reflects latest content even when exporting from source mode
    this.mdEditor.setRemoteHost(tab.remote?.hostId ?? null);
    this.mdEditor.setBaseDir(this.dirOf(tab.remote ? tab.remote.remotePath : tab.filePath));
    if (this.viewMode === 'source') {
      this.mdEditor.setMarkdown(tab.content);
    }

    const html = this.mdEditor.getExportHTML();
    const baseName = tab.title.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '') || '未命名';
    const currentTheme = resolveTheme(this.theme);
    const result = await nativeBridge.exportPdf({
      html,
      suggestedName: `${baseName}.pdf`,
      filePath: tab.filePath,
      accentColor: currentTheme.pdfAccentHex,
    });

    if (result.exported && result.filePath) {
      this.showToast(
        this.t('toast.exportedPdf', { name: result.title || `${baseName}.pdf` }),
        this.t('toast.reveal'),
        () => nativeBridge.revealInFinder(result.filePath!),
      );
    } else if (result.error) {
      this.showToast(this.t('toast.exportFailed', { err: result.error }));
    }
  }

  async exportActiveTabDocx(): Promise<void> {
    this.toggleExportPopover(false);
    this.syncActiveTabContentFromEditor();
    const tab = this.getActiveTab();
    if (!tab) return;

    this.mdEditor.setRemoteHost(tab.remote?.hostId ?? null);
    this.mdEditor.setBaseDir(this.dirOf(tab.remote ? tab.remote.remotePath : tab.filePath));
    if (this.viewMode === 'source') {
      this.mdEditor.setMarkdown(tab.content);
    }

    const docJSON = this.mdEditor.getDocJSON();
    const baseName = tab.title.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '') || '未命名';
    const result = await nativeBridge.exportDocx({
      docJSON,
      suggestedName: `${baseName}.docx`,
      filePath: tab.remote ? tab.remote.remotePath : tab.filePath,
      remoteHostId: tab.remote?.hostId ?? null,
      options: {
        firstLineIndent: this.docxFirstLineIndent,
        stripColors: this.docxStripColors,
      },
    });

    if (result.exported && result.filePath) {
      this.showToast(
        this.t('toast.exportedDocx', { name: result.title || `${baseName}.docx` }),
        this.t('toast.reveal'),
        () => nativeBridge.revealInFinder(result.filePath!),
      );
    } else if (result.error) {
      this.showToast(this.t('toast.exportFailed', { err: result.error }));
    }
  }

  toggleExportPopover(forceState?: boolean): void {
    const next = forceState ?? !this.exportPopoverOpen;
    if (next) this.toggleThemePopover(false);
    this.exportPopoverOpen = next;
    this.elExportPopover.classList.toggle('hidden', !next);
    this.elBtnExport.classList.toggle('active', next);
    this.elBtnExport.setAttribute('aria-expanded', next ? 'true' : 'false');
  }

  private showToast(message: string, actionLabel?: string, onAction?: () => void): void {
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.elToastText.textContent = message;
    if (actionLabel && onAction) {
      this.elToastAction.textContent = actionLabel;
      this.elToastAction.classList.remove('hidden');
      this.elToastAction.onclick = () => {
        onAction();
        this.elToast.classList.add('hidden');
      };
    } else {
      this.elToastAction.classList.add('hidden');
      this.elToastAction.onclick = null;
    }
    this.elToast.classList.remove('hidden');
    this.toastTimer = window.setTimeout(() => {
      this.elToast.classList.add('hidden');
    }, 4500);
  }

  async openFileDialog(): Promise<void> {
    const files = await nativeBridge.openFileDialog();
    if (files.length > 0) {
      this.openExternalFiles(files);
    }
  }

  openExternalFiles(files: Array<{ filePath: string; title: string; content: string }>): void {
    this.syncActiveTabContentFromEditor();
    for (const f of files) {
      const existing = this.tabs.find((t) => t.filePath === f.filePath);
      if (existing) {
        if (!this.isDirty(existing)) {
          existing.content = f.content;
          existing.savedContent = f.content;
        }
        this.activeTabId = existing.id;
      } else {
        // Reuse a single empty initial draft tab if untouched
        const current = this.getActiveTab();
        if (this.tabs.length === 1 && current.isDraft && current.content.trim() === '') {
          current.title = f.title;
          current.filePath = f.filePath;
          current.content = f.content;
          current.savedContent = f.content;
          current.isDraft = false;
          this.activeTabId = current.id;
        } else {
          const tab: NoteTab = {
            id: `tab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            title: f.title,
            filePath: f.filePath,
            content: f.content,
            savedContent: f.content,
            isDraft: false,
            scrollTop: 0,
          };
          this.tabs.push(tab);
          this.activeTabId = tab.id;
        }
      }
    }
    this.loadActiveTabIntoEditor();
    this.renderChrome();
    if (this.sidebarSource === 'remote') this.renderSshTree();
    this.scheduleSaveSession();
  }

  // ==================== View Modes, Theme, Sidebar ====================

  setViewMode(mode: EditorViewMode): void {
    if (mode === this.viewMode) return;
    if (mode === 'source' && this.formatPainterMode !== 'off') {
      this.deactivateFormatPainter(false);
    }
    this.syncActiveTabContentFromEditor();
    this.viewMode = mode;
    this.elModeRender.classList.toggle('active', mode === 'render');
    this.elModeSource.classList.toggle('active', mode === 'source');
    this.loadActiveTabIntoEditor();
    this.focusEditor();
  }

  toggleViewMode(): void {
    this.setViewMode(this.viewMode === 'render' ? 'source' : 'render');
  }

  toggleSidebar(): void {
    this.sidebarOpen = !this.sidebarOpen;
    if (this.sidebarOpen && this.immersiveMode) {
      this.immersiveMode = false;
      this.preImmersiveState = null;
      this.applyImmersiveState();
    }
    this.applySidebarState();
    this.scheduleSaveSession();
  }

  private applySidebarState(): void {
    this.elSidebar.classList.toggle('collapsed', !this.sidebarOpen);
    this.elCanvas.classList.toggle('full-width', !this.sidebarOpen);
    this.elBtnSidebar.classList.toggle('active', this.sidebarOpen);
    this.elBtnSidebarPeek.classList.toggle('hidden', this.sidebarOpen);
  }

  toggleImmersiveMode(forceState?: boolean): void {
    const next = forceState ?? !this.immersiveMode;
    if (next === this.immersiveMode) return;
    this.immersiveMode = next;

    if (this.immersiveMode) {
      this.preImmersiveState = {
        sidebarOpen: this.sidebarOpen,
        formatBarOpen: this.formatBarOpen,
      };
      this.sidebarOpen = false;
      this.formatBarOpen = false;
    } else if (this.preImmersiveState) {
      this.sidebarOpen = this.preImmersiveState.sidebarOpen;
      this.formatBarOpen = this.preImmersiveState.formatBarOpen;
      this.preImmersiveState = null;
    } else {
      this.sidebarOpen = true;
    }

    this.applyImmersiveState();
    this.applySidebarState();
    this.applyFormatBarState();
    this.scheduleSaveSession();
  }

  private applyImmersiveState(): void {
    document.body.classList.toggle('is-immersive', this.immersiveMode);
    this.elBtnFocusMode.classList.toggle('active', this.immersiveMode);
    this.elBtnFocusMode.title = this.immersiveMode ? '退出沉浸模式 (⇧⌘F)' : '沉浸模式 (⇧⌘F)';
  }

  private applySectionStates(): void {
    this.elBtnToggleOutline.classList.toggle('is-collapsed', this.outlineCollapsed);
    this.elBtnToggleOutline.setAttribute('aria-expanded', String(!this.outlineCollapsed));
    this.elOutlineList.classList.toggle('collapsed', this.outlineCollapsed);

    this.elBtnToggleFiles.classList.toggle('is-collapsed', this.filesCollapsed);
    this.elBtnToggleFiles.setAttribute('aria-expanded', String(!this.filesCollapsed));
    this.elFilesList.classList.toggle('collapsed', this.filesCollapsed);
  }

  toggleFormatBar(forceState?: boolean): void {
    this.formatBarOpen = forceState ?? !this.formatBarOpen;
    if (this.formatBarOpen && this.immersiveMode) {
      this.immersiveMode = false;
      this.preImmersiveState = null;
      this.applyImmersiveState();
    }
    this.applyFormatBarState();
    this.updateFormatBarState();
    this.scheduleSaveSession();
  }

  private applyFormatBarState(): void {
    const visible = this.formatBarOpen && this.viewMode === 'render';
    this.elFormatBar.classList.toggle('hidden', !visible);
    this.elCanvas.classList.toggle('has-format-bar', visible);
    this.elBtnFormatBar.classList.toggle('active', this.formatBarOpen);
    this.elToggleFormatBar.checked = this.formatBarOpen;
  }

  private buildFormatSwatches(): void {
    this.elTextColorGrid.innerHTML = '';
    for (const item of TEXT_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `swatch-btn${item.value ? '' : ' swatch-reset'}`;
      btn.title = item.label;
      btn.dataset.textColor = item.value ?? '';
      if (item.value) {
        btn.innerHTML = `<span style="color:${item.value}">A</span>`;
      } else {
        btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><line x1="6.5" y1="17.5" x2="17.5" y2="6.5"/></svg>`;
      }
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        this.mdEditor.setTextColor(item.value);
        this.updateFormatBarState();
      });
      this.elTextColorGrid.appendChild(btn);
    }

    this.elBgColorGrid.innerHTML = '';
    for (const item of BG_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `swatch-btn${item.value ? '' : ' swatch-reset'}`;
      btn.title = item.label;
      btn.dataset.bgColor = item.value ?? '';
      if (item.value) {
        btn.innerHTML = `<span class="swatch-dot" style="background:${item.value}"></span>`;
      } else {
        btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><line x1="6.5" y1="17.5" x2="17.5" y2="6.5"/></svg>`;
      }
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        this.mdEditor.setHighlight(item.value);
        this.updateFormatBarState();
      });
      this.elBgColorGrid.appendChild(btn);
    }
  }

  private normalizeColor(c: string | null): string {
    return (c || '').replace(/\s+/g, '').toLowerCase();
  }

  private updateFormatBarState(): void {
    if (!this.formatBarOpen || this.viewMode !== 'render') return;
    const fmt = this.mdEditor.getFormattingState();
    this.elFormatBar.querySelectorAll<HTMLButtonElement>('[data-fmt]').forEach((btn) => {
      const key = btn.dataset.fmt as keyof Pick<typeof fmt, 'bold' | 'italic' | 'underline' | 'strike'>;
      btn.classList.toggle('active', Boolean(fmt[key]));
    });

    const curText = this.normalizeColor(fmt.textColor);
    this.elTextColorGrid.querySelectorAll<HTMLButtonElement>('.swatch-btn').forEach((btn) => {
      const val = this.normalizeColor(btn.dataset.textColor || null);
      btn.classList.toggle('active', val === curText);
    });

    const curBg = this.normalizeColor(fmt.highlight);
    this.elBgColorGrid.querySelectorAll<HTMLButtonElement>('.swatch-btn').forEach((btn) => {
      const val = this.normalizeColor(btn.dataset.bgColor || null);
      btn.classList.toggle('active', val === curBg);
    });
  }

  private t(key: string, vars?: Record<string, string | number>): string {
    return translate(this.language, key, vars);
  }

  private applyLanguage(): void {
    applyDomTranslations(this.language);
    document.querySelectorAll<HTMLButtonElement>('#seg-language button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.language === this.language);
    });
    this.syncFormatPainterUI();
    this.updateOutline();
    this.updateStatusBar();
    this.updateLiveWatchUI();
    this.renderSshHostBar();
    this.selectSettingsTab(this.activeSettingsTab);
    if (this.nativeSettings) {
      this.renderNativeSettings(this.nativeSettings);
    }
  }

  private describeCopiedFormat(fmt: CopiedFormat): string {
    const parts: string[] = [];
    if (fmt.blockType === 'heading' && fmt.headingLevel) {
      parts.push(`H${fmt.headingLevel}`);
    }
    if (fmt.bold) parts.push(this.t('fmtDesc.bold'));
    if (fmt.italic) parts.push(this.t('fmtDesc.italic'));
    if (fmt.underline) parts.push(this.t('fmtDesc.underline'));
    if (fmt.strike) parts.push(this.t('fmtDesc.strike'));
    if (fmt.code) parts.push(this.t('fmtDesc.code'));
    if (fmt.textColor) parts.push(this.t('fmtDesc.color'));
    if (fmt.highlight) parts.push(this.t('fmtDesc.highlight'));
    return parts.length > 0 ? parts.join(' · ') : this.t('fmtDesc.plain');
  }

  private syncFormatPainterUI(): void {
    const active = this.formatPainterMode !== 'off';
    const locked = this.formatPainterMode === 'locked';
    this.elBtnFormatPainter.classList.toggle('active', active);
    this.elBtnFormatPainter.classList.toggle('locked', locked);
    this.elBtnPanelFormatPainter.classList.toggle('active', active);
    this.elBtnPanelFormatPainter.classList.toggle('locked', locked);
    this.elPanelFormatPainterLabel.textContent = locked
      ? this.t('fmt.painterLocked')
      : active
        ? this.t('fmt.painterActive')
        : this.t('fmt.painter');
    this.elEditorScroll.classList.toggle('format-painter-active', active);
  }

  private activateFormatPainter(mode: 'single' | 'locked'): void {
    if (this.viewMode !== 'render') {
      this.showToast(this.t('toast.painterRenderOnly'));
      return;
    }
    if (mode === 'single' || !this.copiedFormat) {
      this.copiedFormat = this.mdEditor.captureFormat();
    }
    this.formatPainterMode = mode;
    this.syncFormatPainterUI();
    const desc = this.describeCopiedFormat(this.copiedFormat);
    if (mode === 'locked') {
      this.showToast(this.t('toast.painterLocked', { desc }));
    } else {
      this.showToast(this.t('toast.painterArmed', { desc }));
    }
  }

  private deactivateFormatPainter(notify = false): void {
    if (this.formatPainterMode === 'off') return;
    this.formatPainterMode = 'off';
    this.syncFormatPainterUI();
    if (notify) {
      this.showToast(this.t('toast.painterExit'));
    }
  }

  private handleFormatPainterButtonClick(e: MouseEvent): void {
    if (e.detail >= 2) {
      this.activateFormatPainter('locked');
      return;
    }
    if (this.formatPainterMode !== 'off') {
      this.deactivateFormatPainter(true);
    } else {
      this.activateFormatPainter('single');
    }
  }

  private applyCopiedFormatFromShortcut(): void {
    if (this.viewMode !== 'render') {
      this.showToast(this.t('toast.painterRenderOnly'));
      return;
    }
    if (!this.copiedFormat) {
      this.showToast(this.t('toast.painterEmpty'));
      return;
    }
    if (this.mdEditor.applyFormat(this.copiedFormat)) {
      this.updateFormatBarState();
      if (this.formatPainterMode === 'single') {
        this.deactivateFormatPainter(false);
      }
      this.showToast(this.t('toast.painterApplied', { desc: this.describeCopiedFormat(this.copiedFormat) }));
    }
  }

  toggleTheme(): void {
    const next = resolveTheme(this.theme).pairId;
    this.setTheme(next);
  }

  setTheme(themeId: string, broadcast = true): void {
    const def = resolveTheme(themeId);
    this.applyTheme(def.id);
    this.scheduleSaveSession();
    if (broadcast) {
      nativeBridge.broadcastPrefs({ theme: def.id });
    }
  }

  toggleThemePopover(forceState?: boolean): void {
    const next = forceState ?? !this.themePopoverOpen;
    if (next) this.toggleExportPopover(false);
    this.themePopoverOpen = next;
    this.elThemePopover.classList.toggle('hidden', !this.themePopoverOpen);
    this.elBtnTheme.classList.toggle('active', this.themePopoverOpen);
  }

  private buildThemePicker(): void {
    const renderCards = (container: HTMLElement, closePopoverOnPick: boolean) => {
      container.innerHTML = '';
      for (const t of THEMES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'theme-card';
        btn.dataset.themeOption = t.id;
        btn.innerHTML = `
          <div class="theme-card-preview">
            <span class="theme-preview-side" style="background:${t.chromeHex}"></span>
            <span class="theme-preview-canvas" style="background:${t.canvasHex}">
              <span class="theme-preview-accent" style="background:${t.accentHex}"></span>
            </span>
          </div>
          <div class="theme-card-meta">
            <span class="theme-card-name">${t.name}</span>
            <span class="theme-card-sub">${t.subtitle}</span>
          </div>`;
        btn.addEventListener('click', () => {
          this.setTheme(t.id);
          if (closePopoverOnPick) this.toggleThemePopover(false);
        });
        container.appendChild(btn);
      }
    };
    renderCards(this.elThemeGrid, true);
    renderCards(this.elSettingsThemeGrid, false);
  }

  private applyTheme(themeId: ThemeId): void {
    const def = resolveTheme(themeId);
    this.theme = def.id;
    document.body.setAttribute('data-theme', def.id);
    document.body.setAttribute('data-appearance', def.appearance);
    document.querySelectorAll<HTMLButtonElement>('.theme-card').forEach((card) => {
      card.classList.toggle('active', card.dataset.themeOption === def.id);
    });
    nativeBridge.setNativeTheme({
      theme: def.id,
      appearance: def.appearance,
      chromeHex: def.chromeHex,
    });
  }

  private applyTypographySettings(): void {
    document.body.setAttribute('data-font-size', this.fontSize);
    document.body.setAttribute('data-editor-width', this.editorWidth);
    document.querySelectorAll<HTMLButtonElement>('#seg-language button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.language === this.language);
    });
    document.querySelectorAll<HTMLButtonElement>('#seg-font-size button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.fontSize === this.fontSize);
    });
    document.querySelectorAll<HTMLButtonElement>('#seg-editor-width button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.editorWidth === this.editorWidth);
    });
    this.elToggleAutoSave.checked = this.autoSaveFiles;
    this.elToggleDocxIndent.checked = this.docxFirstLineIndent;
    this.elToggleDocxStripColors.checked = this.docxStripColors;
  }

  // ==================== Settings Center ====================

  openSettings(tabName: 'appearance' | 'files' | 'system' | 'about' = 'appearance'): void {
    this.toggleThemePopover(false);
    this.toggleExportPopover(false);
    this.settingsOpen = true;
    this.elSettingsOverlay.classList.remove('hidden');
    this.elBtnSettings.classList.add('active');
    this.selectSettingsTab(tabName);
    this.applyTypographySettings();
    this.elToggleFormatBar.checked = this.formatBarOpen;
    void this.refreshNativeSettings();
  }

  closeSettings(): void {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    this.elSettingsOverlay.classList.add('hidden');
    this.elBtnSettings.classList.remove('active');
    this.focusEditor();
  }

  private selectSettingsTab(tabName: string): void {
    this.activeSettingsTab = tabName;
    const titles: Record<string, string> = {
      appearance: this.t('settings.tab.appearance'),
      files: this.t('settings.tab.files'),
      system: this.t('settings.tab.system'),
      about: this.t('settings.tab.about'),
    };
    this.elSettingsPanelTitle.textContent = titles[tabName] || this.t('settings.title');
    this.elSettingsOverlay.querySelectorAll<HTMLButtonElement>('[data-settings-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.settingsTab === tabName);
    });
    this.elSettingsOverlay.querySelectorAll<HTMLElement>('[data-settings-pane]').forEach((pane) => {
      pane.classList.toggle('hidden', pane.dataset.settingsPane !== tabName);
    });
  }

  private formatDisplayPath(path: string): string {
    if (!path) return this.t('settings.dirUnset');
    return path.replace(/^\/Users\/[^/]+/, '~');
  }

  private renderNativeSettings(info: AppSettingsInfo): void {
    this.nativeSettings = info;
    this.elSettingNotesDir.textContent = this.formatDisplayPath(info.notesDir);
    this.elSettingNotesDir.title = info.notesDir || '';
    this.elSettingPdfDir.textContent = this.formatDisplayPath(info.pdfDir);
    this.elSettingPdfDir.title = info.pdfDir || '';
    this.elSettingDocxDir.textContent = this.formatDisplayPath(info.docxDir);
    this.elSettingDocxDir.title = info.docxDir || '';
    this.elAboutVersion.textContent = this.t('about.version', { v: info.appVersion });
    this.elBrandVersion.textContent = `v${info.appVersion}`;

    if (info.isDefaultMarkdownApp) {
      this.elSettingDefaultDesc.textContent = this.t('settings.defaultAppIsDefault');
      this.elSettingDefaultBadge.classList.remove('hidden');
      this.elBtnSetDefaultApp.textContent = this.t('settings.defaultAppReapply');
      this.elBtnSetDefaultApp.classList.remove('primary');
    } else {
      this.elSettingDefaultDesc.textContent = this.t('settings.defaultAppOther', { name: info.defaultAppName });
      this.elSettingDefaultBadge.classList.add('hidden');
      this.elBtnSetDefaultApp.textContent = this.t('settings.defaultAppSet');
      this.elBtnSetDefaultApp.classList.add('primary');
    }
  }

  private async refreshNativeSettings(): Promise<void> {
    const info = await nativeBridge.getAppSettings();
    this.renderNativeSettings(info);
  }

  private focusEditor(): void {
    if (this.viewMode === 'render') {
      this.mdEditor.focus();
    } else {
      this.elSourceEditor.focus();
    }
  }

  private autoResizeSourceEditor(): void {
    this.elSourceEditor.style.height = 'auto';
    this.elSourceEditor.style.height = `${Math.max(this.elEditorScroll.clientHeight - 120, this.elSourceEditor.scrollHeight)}px`;
  }

  // ==================== Find Bar ====================

  toggleFind(forceState?: boolean): void {
    this.findOpen = forceState ?? !this.findOpen;
    this.elFindBar.classList.toggle('hidden', !this.findOpen);
    this.elBtnFind.classList.toggle('active', this.findOpen);

    if (this.findOpen) {
      this.elFindInput.focus();
      this.elFindInput.select();
      if (this.elFindInput.value) {
        this.runSearch(0);
      } else {
        this.elFindCount.textContent = '0 / 0';
      }
    } else {
      this.mdEditor.setSearch('', 0);
      this.focusEditor();
    }
  }

  private runSearch(index: number): void {
    const query = this.elFindInput.value;
    if (!query) {
      this.mdEditor.setSearch('', 0);
      this.elFindCount.textContent = '0 / 0';
      return;
    }

    if (this.viewMode === 'render') {
      const res = this.mdEditor.setSearch(query, index);
      this.findIndex = res.current > 0 ? res.current - 1 : 0;
      this.elFindCount.textContent = `${res.current} / ${res.total}`;
    } else {
      const text = this.elSourceEditor.value.toLowerCase();
      const q = query.toLowerCase();
      const matches: number[] = [];
      let pos = text.indexOf(q);
      while (pos !== -1) {
        matches.push(pos);
        pos = text.indexOf(q, pos + Math.max(1, q.length));
      }
      if (matches.length === 0) {
        this.elFindCount.textContent = '0 / 0';
        return;
      }
      this.findIndex = ((index % matches.length) + matches.length) % matches.length;
      const start = matches[this.findIndex];
      this.elSourceEditor.setSelectionRange(start, start + query.length);
      this.elFindCount.textContent = `${this.findIndex + 1} / ${matches.length}`;
    }
  }

  // ==================== Rendering Chrome ====================

  private renderChrome(): void {
    this.renderTabs();
    this.renderSidebarFiles();
    this.updateOutline();
    this.updateStatusBar();
  }

  private renderTabs(): void {
    this.elTabsStrip.innerHTML = '';
    for (let i = 0; i < this.tabs.length; i++) {
      const tab = this.tabs[i];
      const isActive = tab.id === this.activeTabId;
      const dirty = this.isDirty(tab);

      const el = document.createElement('div');
      el.className = `tab-item${isActive ? ' active' : ''}`;
      el.role = 'tab';
      el.dataset.tabId = tab.id;
      const tooltipPath = tab.remote
        ? `SSH ${tab.remote.hostAlias}:${tab.remote.remotePath}`
        : tab.filePath || tab.title;
      el.title = this.tabs.length > 1 ? `${tooltipPath}（拖出标签栏可打开新窗口）` : tooltipPath;

      const indicator = dirty ? `<span class="tab-dot" title="未保存"></span>` : ICON_FILE;
      const remoteBadge = tab.remote ? `<span class="tab-remote-badge"></span>` : '';
      el.innerHTML = `${indicator}${remoteBadge}<span class="tab-title"></span><button class="tab-close" title="关闭标签 (⌘W)">${ICON_CLOSE}</button>`;
      if (tab.remote) {
        el.querySelector('.tab-remote-badge')!.textContent = tab.remote.hostAlias;
      }
      el.querySelector('.tab-title')!.textContent = tab.title;

      let suppressedClick = false;
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest('.tab-close')) return;
        this.beginTabDrag(tab, el, e, () => {
          suppressedClick = true;
        });
      });

      el.addEventListener('click', () => {
        if (suppressedClick) {
          suppressedClick = false;
          return;
        }
        this.selectTab(tab.id);
      });

      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.openTabContextMenu(tab.id, e.clientX, e.clientY);
      });

      el.addEventListener('auxclick', (e) => {
        if (e.button === 1) {
          e.preventDefault();
          void this.closeTab(tab.id);
        }
      });

      el.querySelector('.tab-close')!.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.closeTab(tab.id);
      });

      this.elTabsStrip.appendChild(el);
    }
  }

  private beginTabDrag(tab: NoteTab, el: HTMLElement, startEvent: MouseEvent, onDragged: () => void): void {
    const startX = startEvent.clientX;
    const startY = startEvent.clientY;
    const stripRect = this.elTabsStrip.getBoundingClientRect();
    const stripCenterY = stripRect.top + stripRect.height / 2;
    let dragging = false;
    let willDetach = false;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragging && Math.hypot(dx, dy) < 7) return;

      if (!dragging) {
        dragging = true;
        onDragged();
        this.closeTabContextMenu();
        el.classList.add('is-dragging');
        this.elTabDragTitle.textContent = tab.title;
        this.elTabDragGhost.classList.remove('hidden');
      }

      this.elTabDragGhost.style.left = `${ev.clientX}px`;
      this.elTabDragGhost.style.top = `${ev.clientY}px`;

      const verticalDist = Math.abs(ev.clientY - stripCenterY);
      const outsideWindow =
        ev.clientY < 0 || ev.clientY > window.innerHeight || ev.clientX < 0 || ev.clientX > window.innerWidth;
      willDetach = this.tabs.length > 1 && (verticalDist > 42 || outsideWindow);

      this.elTabDragGhost.classList.toggle('will-detach', willDetach);
      this.elTabDragHint.classList.toggle('hidden', !willDetach);

      // Reorder tabs smoothly when dragging horizontally inside the tab bar
      if (!willDetach && this.tabs.length > 1) {
        const currentIdx = this.tabs.findIndex((t) => t.id === tab.id);
        if (currentIdx === -1) return;
        const tabNodes = Array.from(this.elTabsStrip.querySelectorAll<HTMLElement>('.tab-item'));
        for (let i = 0; i < tabNodes.length; i++) {
          if (i === currentIdx) continue;
          const r = tabNodes[i].getBoundingClientRect();
          const mid = r.left + r.width / 2;
          if ((i < currentIdx && ev.clientX < mid) || (i > currentIdx && ev.clientX > mid)) {
            const [moved] = this.tabs.splice(currentIdx, 1);
            this.tabs.splice(i, 0, moved);
            this.renderTabs();
            const movedEl = this.elTabsStrip.querySelector<HTMLElement>(`[data-tab-id="${tab.id}"]`);
            movedEl?.classList.add('is-dragging');
            this.renderSidebarFiles();
            this.scheduleSaveSession();
            break;
          }
        }
      }
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (!dragging) return;

      this.elTabDragGhost.classList.add('hidden');
      this.elTabDragGhost.classList.remove('will-detach');
      this.elTabsStrip.querySelectorAll('.is-dragging').forEach((n) => n.classList.remove('is-dragging'));

      if (willDetach) {
        this.detachTabToNewWindow(tab.id);
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  private openTabContextMenu(tabId: string, clientX: number, clientY: number): void {
    this.contextMenuTabId = tabId;
    const canMulti = this.tabs.length > 1;
    this.elCtxDetachTab.disabled = !canMulti;
    this.elCtxCloseOthers.disabled = !canMulti;

    const menuW = 172;
    const menuH = 148;
    const x = Math.min(clientX, window.innerWidth - menuW - 8);
    const y = Math.min(clientY, window.innerHeight - menuH - 8);
    this.elTabContextMenu.style.left = `${Math.max(8, x)}px`;
    this.elTabContextMenu.style.top = `${Math.max(8, y)}px`;
    this.elTabContextMenu.classList.remove('hidden');
  }

  private closeTabContextMenu(): void {
    if (!this.contextMenuTabId) return;
    this.contextMenuTabId = null;
    this.elTabContextMenu.classList.add('hidden');
  }

  private renderSidebarFiles(): void {
    this.elFilesCount.textContent = String(this.tabs.length);
    this.elFilesList.innerHTML = '';
    for (const tab of this.tabs) {
      const isActive = tab.id === this.activeTabId;
      const item = document.createElement('div');
      item.className = `nav-item${isActive ? ' active' : ''}`;
      item.title = tab.filePath || tab.title;

      const label = document.createElement('span');
      label.className = 'nav-item-text';
      label.textContent = tab.title;
      item.appendChild(label);

      if (tab.remote) {
        const badge = document.createElement('span');
        badge.className = 'draft-badge';
        badge.textContent = tab.remote.hostAlias;
        item.appendChild(badge);
      } else if (tab.isDraft) {
        const badge = document.createElement('span');
        badge.className = 'draft-badge';
        badge.textContent = '草稿';
        item.appendChild(badge);
      }

      item.addEventListener('click', () => this.selectTab(tab.id));
      this.elFilesList.appendChild(item);
    }
  }

  private extractOutlineFromSource(markdown: string): OutlineItem[] {
    const items: OutlineItem[] = [];
    const lines = markdown.split('\n');
    let inFence = false;
    let offset = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^```/.test(line.trim())) {
        inFence = !inFence;
      } else if (!inFence) {
        const m = line.match(/^(#{1,4})\s+(.+)$/);
        if (m) {
          items.push({
            id: `src-${i}`,
            level: m[1].length,
            text: m[2].trim(),
            pos: offset,
          });
        }
      }
      offset += line.length + 1;
    }
    return items;
  }

  private updateOutline(): void {
    const tab = this.getActiveTab();
    const items =
      this.viewMode === 'render' ? this.mdEditor.extractOutline() : this.extractOutlineFromSource(tab.content);

    this.elOutlineList.innerHTML = '';
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nav-empty';
      empty.textContent = this.t('sidebar.noOutline');
      this.elOutlineList.appendChild(empty);
      return;
    }

    if (!this.activeOutlineId || !items.some((i) => i.id === this.activeOutlineId)) {
      this.activeOutlineId = items[0].id;
    }

    let hiddenBelowLevel: number | null = null;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (hiddenBelowLevel !== null) {
        if (item.level > hiddenBelowLevel) continue;
        hiddenBelowLevel = null;
      }

      const next = items[i + 1];
      const hasChildren = Boolean(next && next.level > item.level);
      const key = `${item.level}:${item.text}:${i}`;
      const isNodeCollapsed = hasChildren && this.collapsedOutlineKeys.has(key);
      if (isNodeCollapsed) {
        hiddenBelowLevel = item.level;
      }

      const el = document.createElement('div');
      el.className = `nav-item level-${Math.min(4, item.level)}${item.id === this.activeOutlineId ? ' active' : ''}`;
      el.title = item.text;

      if (hasChildren) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = `outline-toggle${isNodeCollapsed ? ' is-collapsed' : ''}`;
        toggle.title = isNodeCollapsed ? '展开子标题' : '折叠子标题';
        toggle.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
        toggle.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.collapsedOutlineKeys.has(key)) {
            this.collapsedOutlineKeys.delete(key);
          } else {
            this.collapsedOutlineKeys.add(key);
          }
          this.updateOutline();
        });
        el.appendChild(toggle);
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'outline-spacer';
        el.appendChild(spacer);
      }

      const text = document.createElement('span');
      text.className = 'nav-item-text';
      text.textContent = item.text;
      el.appendChild(text);

      el.addEventListener('click', () => {
        this.activeOutlineId = item.id;
        this.updateOutline();
        if (this.viewMode === 'render') {
          this.mdEditor.scrollToPos(item.pos);
        } else {
          this.elSourceEditor.focus();
          this.elSourceEditor.setSelectionRange(item.pos, item.pos);
        }
      });

      this.elOutlineList.appendChild(el);
    }
  }

  private countWordsFromPlain(text: string): number {
    const plain = text.trim();
    if (!plain) return 0;
    const cjk = (plain.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
    const latin = (plain.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
    return cjk + latin;
  }

  private countWordsFromMarkdown(markdown: string): number {
    const plain = markdown
      .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[^\n]*/g, ''))
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[#>*_`~|\-\[\]()]/g, ' ');
    return this.countWordsFromPlain(plain);
  }

  private updateStatusBar(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const dirty = this.isDirty(tab);

    this.elStatusDot.classList.toggle('saved', !dirty && !tab.isDraft);
    if (tab.remote) {
      this.elStatusPath.textContent = dirty
        ? `SSH · ${tab.remote.hostAlias}:${tab.remote.remotePath} · ${this.t('status.unsaved')}`
        : `SSH · ${tab.remote.hostAlias}:${tab.remote.remotePath} · ${this.t('status.saved')}`;
    } else if (tab.filePath) {
      const compactPath = tab.filePath.replace(/^\/Users\/[^/]+/, '~');
      this.elStatusPath.textContent = dirty
        ? `${compactPath} · ${this.t('status.unsaved')}`
        : `${compactPath} · ${this.t('status.saved')}`;
    } else {
      this.elStatusPath.textContent = this.t('status.draft');
    }
    this.updateLiveWatchUI();
    const words =
      this.viewMode === 'render'
        ? this.countWordsFromPlain(this.mdEditor.getPlainText())
        : this.countWordsFromMarkdown(tab.content);
    this.elStatusWords.textContent = this.t('status.words', { n: words });
  }

  private updateTableBar(): void {
    const show = this.viewMode === 'render' && this.mdEditor.isInTable();
    this.elTableBar.classList.toggle('hidden', !show);
    if (!show) return;

    const align = this.mdEditor.getActiveColumnAlign() ?? 'left';
    this.elTableBar.querySelectorAll<HTMLButtonElement>('[data-table-align]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tableAlign === align);
    });
    this.elBtnTableResetWidths.classList.toggle('hidden', !this.mdEditor.hasResizedColumns());
  }

  // ==================== Event Bindings ====================

  private bindEvents(): void {
    // Window drag / double-click zoom on empty titlebar areas
    this.elTitlebar.addEventListener('mousedown', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('button, .tab-item, input')) return;
      if (e.button === 0 && e.detail === 1) {
        nativeBridge.startWindowDrag();
      }
    });
    this.elTitlebar.addEventListener('dblclick', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('button, .tab-item, input')) return;
      nativeBridge.toggleWindowZoom();
    });

    this.elBtnSidebar.addEventListener('click', () => this.toggleSidebar());
    document.getElementById('btn-sidebar-collapse')!.addEventListener('click', () => this.toggleSidebar());
    this.elBtnSidebarPeek.addEventListener('click', () => this.toggleSidebar());
    this.elBtnFocusMode.addEventListener('click', () => this.toggleImmersiveMode());
    this.elBtnToggleOutline.addEventListener('click', () => {
      this.outlineCollapsed = !this.outlineCollapsed;
      this.applySectionStates();
      this.scheduleSaveSession();
    });
    this.elBtnToggleFiles.addEventListener('click', () => {
      this.filesCollapsed = !this.filesCollapsed;
      this.applySectionStates();
      this.scheduleSaveSession();
    });
    this.elBtnExport.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleExportPopover();
    });
    document.getElementById('btn-export-docx')!.addEventListener('click', () => {
      this.toggleExportPopover(false);
      void this.exportActiveTabDocx();
    });
    document.getElementById('btn-export-pdf-opt')!.addEventListener('click', () => {
      this.toggleExportPopover(false);
      void this.exportActiveTabPdf();
    });
    this.elBtnFormatPainter.addEventListener('mousedown', (e) => e.preventDefault());
    this.elBtnFormatPainter.addEventListener('click', (e) => this.handleFormatPainterButtonClick(e));
    this.elBtnPanelFormatPainter.addEventListener('mousedown', (e) => e.preventDefault());
    this.elBtnPanelFormatPainter.addEventListener('click', (e) => this.handleFormatPainterButtonClick(e));
    this.elEditorMount.addEventListener('mouseup', (e) => {
      if (e.button !== 0 || this.formatPainterMode === 'off' || !this.copiedFormat || this.viewMode !== 'render') {
        return;
      }
      if (e.target instanceof Element && e.target.closest('.code-card-header, .image-handle, .heading-fold-btn, .heading-fold-pill, .math-inline, .math-block')) {
        return;
      }
      const modeAtMouseUp = this.formatPainterMode;
      const fmtToApply = this.copiedFormat;
      window.setTimeout(() => {
        if (this.formatPainterMode === 'off' || this.viewMode !== 'render') return;
        const applied = this.mdEditor.applyFormat(fmtToApply);
        if (applied) {
          this.updateFormatBarState();
          if (modeAtMouseUp === 'single') {
            this.deactivateFormatPainter(false);
          }
        }
      }, 0);
    });
    this.elBtnFormatBar.addEventListener('click', () => this.toggleFormatBar());
    document.getElementById('btn-format-close')!.addEventListener('click', () => this.toggleFormatBar(false));

    this.elFormatBar.querySelectorAll<HTMLButtonElement>('[data-fmt]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        switch (btn.dataset.fmt) {
          case 'bold': this.mdEditor.toggleBold(); break;
          case 'italic': this.mdEditor.toggleItalic(); break;
          case 'underline': this.mdEditor.toggleUnderline(); break;
          case 'strike': this.mdEditor.toggleStrike(); break;
        }
        this.updateFormatBarState();
      });
    });

    const insertTblBtn = document.getElementById('btn-panel-insert-table')!;
    insertTblBtn.addEventListener('mousedown', (e) => e.preventDefault());
    insertTblBtn.addEventListener('click', () => {
      if (this.viewMode !== 'render') this.setViewMode('render');
      this.mdEditor.insertTable();
      this.updateTableBar();
    });

    const clearFmtBtn = document.getElementById('btn-clear-format')!;
    clearFmtBtn.addEventListener('mousedown', (e) => e.preventDefault());
    clearFmtBtn.addEventListener('click', () => {
      this.mdEditor.clearFormatting();
      this.updateFormatBarState();
    });

    document.getElementById('btn-new-tab')!.addEventListener('click', () => this.newTab());
    document.getElementById('btn-sidebar-new')!.addEventListener('click', () => this.newTab());
    this.elBtnFind.addEventListener('click', () => this.toggleFind());
    this.elBtnTheme.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleThemePopover();
    });
    this.elBtnSettings.addEventListener('click', () => {
      if (this.settingsOpen) this.closeSettings();
      else this.openSettings('appearance');
    });
    document.getElementById('btn-settings-close')!.addEventListener('click', () => this.closeSettings());
    this.elSettingsOverlay.addEventListener('mousedown', (e) => {
      if (e.target === this.elSettingsOverlay) this.closeSettings();
    });
    this.elSettingsOverlay.querySelectorAll<HTMLButtonElement>('[data-settings-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.settingsTab) this.selectSettingsTab(btn.dataset.settingsTab);
      });
    });

    document.querySelectorAll<HTMLButtonElement>('#seg-language button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.language as AppLanguage | undefined;
        if (!val || val === this.language) return;
        this.language = val;
        this.applyLanguage();
        this.scheduleSaveSession();
        nativeBridge.broadcastPrefs({ language: val });
      });
    });

    document.querySelectorAll<HTMLButtonElement>('#seg-font-size button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.fontSize as EditorFontSize | undefined;
        if (!val) return;
        this.fontSize = val;
        this.applyTypographySettings();
        this.scheduleSaveSession();
        nativeBridge.broadcastPrefs({ fontSize: val });
      });
    });

    document.querySelectorAll<HTMLButtonElement>('#seg-editor-width button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.editorWidth as EditorWidth | undefined;
        if (!val) return;
        this.editorWidth = val;
        this.applyTypographySettings();
        this.scheduleSaveSession();
        nativeBridge.broadcastPrefs({ editorWidth: val });
      });
    });

    this.elToggleFormatBar.addEventListener('change', () => {
      this.toggleFormatBar(this.elToggleFormatBar.checked);
    });

    this.elToggleAutoSave.addEventListener('change', () => {
      this.autoSaveFiles = this.elToggleAutoSave.checked;
      this.scheduleSaveSession();
      nativeBridge.broadcastPrefs({ autoSaveFiles: this.autoSaveFiles });
    });

    this.elToggleDocxIndent.addEventListener('change', () => {
      this.docxFirstLineIndent = this.elToggleDocxIndent.checked;
      this.scheduleSaveSession();
      nativeBridge.broadcastPrefs({ docxFirstLineIndent: this.docxFirstLineIndent });
    });

    this.elToggleDocxStripColors.addEventListener('change', () => {
      this.docxStripColors = this.elToggleDocxStripColors.checked;
      this.scheduleSaveSession();
      nativeBridge.broadcastPrefs({ docxStripColors: this.docxStripColors });
    });

    // Tab context menu actions
    this.elCtxDetachTab.addEventListener('click', () => {
      const id = this.contextMenuTabId;
      this.closeTabContextMenu();
      if (id) this.detachTabToNewWindow(id);
    });
    document.getElementById('ctx-new-window')!.addEventListener('click', () => {
      this.closeTabContextMenu();
      nativeBridge.newWindow();
    });
    document.getElementById('ctx-close-tab')!.addEventListener('click', () => {
      const id = this.contextMenuTabId;
      this.closeTabContextMenu();
      if (id) void this.closeTab(id);
    });
    this.elCtxCloseOthers.addEventListener('click', () => {
      const id = this.contextMenuTabId;
      this.closeTabContextMenu();
      if (id) void this.closeOtherTabs(id);
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.contextMenuTabId) return;
      if (!(e.target instanceof Element && e.target.closest('#tab-context-menu'))) {
        this.closeTabContextMenu();
      }
    });

    document.getElementById('btn-open-notes-dir')!.addEventListener('click', () => {
      if (this.nativeSettings?.notesDir) nativeBridge.openFolder(this.nativeSettings.notesDir);
    });
    document.getElementById('btn-change-notes-dir')!.addEventListener('click', async () => {
      const path = await nativeBridge.chooseNotesDir();
      if (path) {
        await this.refreshNativeSettings();
        this.showToast('已更新默认笔记保存目录');
      }
    });
    document.getElementById('btn-open-pdf-dir')!.addEventListener('click', () => {
      if (this.nativeSettings?.pdfDir) nativeBridge.openFolder(this.nativeSettings.pdfDir);
    });
    document.getElementById('btn-change-pdf-dir')!.addEventListener('click', async () => {
      const path = await nativeBridge.choosePdfDir();
      if (path) {
        await this.refreshNativeSettings();
        this.showToast('已更新默认 PDF 导出目录');
      }
    });
    document.getElementById('btn-open-docx-dir')!.addEventListener('click', () => {
      if (this.nativeSettings?.docxDir) nativeBridge.openFolder(this.nativeSettings.docxDir);
    });
    document.getElementById('btn-change-docx-dir')!.addEventListener('click', async () => {
      const path = await nativeBridge.chooseDocxDir();
      if (path) {
        await this.refreshNativeSettings();
        this.showToast('已更新默认 Word 导出目录');
      }
    });
    this.elBtnSetDefaultApp.addEventListener('click', async () => {
      const res = await nativeBridge.setDefaultMarkdownApp();
      if (res) {
        this.renderNativeSettings(res);
        this.showToast(res.ok ? '已将 7note 设为默认 Markdown 编辑器' : `设置失败：${res.error || '未知错误'}`);
      }
    });
    document.addEventListener('mousedown', (e) => {
      if (this.themePopoverOpen && !(e.target instanceof Element && e.target.closest('#theme-popover, #btn-theme'))) {
        this.toggleThemePopover(false);
      }
      if (this.exportPopoverOpen && !(e.target instanceof Element && e.target.closest('#export-popover, #btn-export'))) {
        this.toggleExportPopover(false);
      }
      if (this.sshPopoverOpen && !(e.target instanceof Element && e.target.closest('#ssh-host-popover, #btn-ssh-host-picker'))) {
        this.toggleSshHostPopover(false);
      }
    });

    // Remote SSH bindings
    this.elSegSidebarSource.querySelectorAll<HTMLButtonElement>('[data-source]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const src = btn.dataset.source as 'local' | 'remote' | undefined;
        if (src) this.setSidebarSource(src);
      });
    });
    this.elBtnSshHostPicker.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.toggleSshHostPopover();
    });
    this.elBtnSshRefresh.addEventListener('click', () => {
      if (this.activeSshHostId) {
        void this.loadSshDirectory(this.activeSshDir);
      } else {
        void this.refreshSshHosts();
      }
    });
    this.elBtnSshAdd.addEventListener('click', () => this.openSshAddModal());
    this.elBtnSshPopAdd.addEventListener('click', () => {
      this.toggleSshHostPopover(false);
      this.openSshAddModal();
    });
    this.elBtnSshUp.addEventListener('click', () => {
      if (!this.activeSshHostId) return;
      const parent = this.parentRemoteDir(this.activeSshDir);
      void this.loadSshDirectory(parent);
    });
    this.elBtnSshPinCur.addEventListener('click', () => {
      if (!this.activeSshHostId) return;
      void this.togglePinCurrentSshDir();
    });
    this.elBtnSshNewMd.addEventListener('click', () => {
      if (!this.activeSshHostId) return;
      void this.createNewRemoteMarkdown();
    });
    document.getElementById('btn-ssh-modal-close')!.addEventListener('click', () => this.closeSshModal());
    document.getElementById('btn-ssh-add-cancel')!.addEventListener('click', () => this.closeSshModal());
    document.getElementById('btn-ssh-pw-cancel')!.addEventListener('click', () => this.closeSshModal());
    this.elSshModalOverlay.addEventListener('mousedown', (e) => {
      if (e.target === this.elSshModalOverlay) this.closeSshModal();
    });
    this.elSshAddForm.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.submitSshAddForm();
    });
    this.elSshPwForm.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.submitSshPwForm();
    });
    this.elBtnLiveWatch.addEventListener('click', () => this.toggleLiveWatch());

    // Auto-update & About GitHub bindings
    this.elBtnCheckUpdates.addEventListener('click', () => void this.checkForUpdates(true));
    document.getElementById('btn-open-github')!.addEventListener('click', () => {
      nativeBridge.openExternalUrl('https://github.com/Z7777777ZZ/7note');
    });
    document.getElementById('btn-update-close')!.addEventListener('click', () => this.closeUpdateModal());
    this.elBtnUpdateLater.addEventListener('click', () => this.closeUpdateModal());
    this.elUpdateModalOverlay.addEventListener('mousedown', (e) => {
      if (e.target === this.elUpdateModalOverlay) this.closeUpdateModal();
    });
    this.elBtnUpdateInstall.addEventListener('click', () => void this.startInstallUpdate());
    this.elModeRender.addEventListener('click', () => this.setViewMode('render'));
    this.elModeSource.addEventListener('click', () => this.setViewMode('source'));

    // Source textarea input
    this.elSourceEditor.addEventListener('input', () => {
      this.autoResizeSourceEditor();
      this.handleContentChanged();
    });

    // Tab indentation in source mode
    this.elSourceEditor.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = this.elSourceEditor.selectionStart;
        const end = this.elSourceEditor.selectionEnd;
        const val = this.elSourceEditor.value;
        this.elSourceEditor.value = `${val.slice(0, start)}  ${val.slice(end)}`;
        this.elSourceEditor.selectionStart = this.elSourceEditor.selectionEnd = start + 2;
        this.handleContentChanged();
      }
    });

    // Find bar interactions
    this.elFindInput.addEventListener('input', () => this.runSearch(0));
    this.elFindInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.runSearch(this.findIndex + (e.shiftKey ? -1 : 1));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.toggleFind(false);
      }
    });
    document.getElementById('find-prev')!.addEventListener('click', () => this.runSearch(this.findIndex - 1));
    document.getElementById('find-next')!.addEventListener('click', () => this.runSearch(this.findIndex + 1));
    document.getElementById('find-close')!.addEventListener('click', () => this.toggleFind(false));

    // Contextual table actions
    this.elTableBar.querySelectorAll<HTMLButtonElement>('[data-table-cmd]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        const cmd = btn.dataset.tableCmd;
        if (cmd) {
          this.mdEditor.runTableCommand(cmd);
          this.updateTableBar();
        }
      });
    });

    // Click empty area below prose to focus editor (or escape trailing table cleanly)
    this.elEditorScroll.addEventListener('click', (e) => {
      if (e.target === this.elEditorScroll) {
        if (this.viewMode === 'render') {
          this.mdEditor.ensureTrailingParagraphIfEndingWithTable();
        } else {
          this.focusEditor();
        }
      }
    });

    // Global keyboard shortcuts (also works in browser preview; native app menu routes to same actions)
    window.addEventListener('keydown', (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === 'Escape') {
        if (this.formatPainterMode !== 'off') {
          e.preventDefault();
          this.deactivateFormatPainter(true);
          return;
        }
        if (this.contextMenuTabId) {
          e.preventDefault();
          this.closeTabContextMenu();
          return;
        }
        if (this.updateModalOpen) {
          e.preventDefault();
          this.closeUpdateModal();
          return;
        }
        if (this.settingsOpen) {
          e.preventDefault();
          this.closeSettings();
          return;
        }
        if (this.sshModalMode !== 'none') {
          e.preventDefault();
          this.closeSshModal();
          return;
        }
        if (this.sshPopoverOpen) {
          e.preventDefault();
          this.toggleSshHostPopover(false);
          return;
        }
        if (this.themePopoverOpen) {
          e.preventDefault();
          this.toggleThemePopover(false);
          return;
        }
        if (this.exportPopoverOpen) {
          e.preventDefault();
          this.toggleExportPopover(false);
          return;
        }
        if (this.findOpen) {
          e.preventDefault();
          this.toggleFind(false);
          return;
        }
      }
      if (!mod) return;

      const key = e.key.toLowerCase();
      if (e.altKey && !e.shiftKey && (e.code === 'KeyC' || key === 'c')) {
        e.preventDefault();
        this.activateFormatPainter('single');
      } else if (e.altKey && !e.shiftKey && (e.code === 'KeyV' || key === 'v')) {
        e.preventDefault();
        this.applyCopiedFormatFromShortcut();
      } else if (key === ',' && !e.shiftKey) {
        e.preventDefault();
        if (this.settingsOpen) this.closeSettings();
        else this.openSettings('appearance');
      } else if (key === 't' && !e.shiftKey) {
        e.preventDefault();
        this.newTab();
      } else if (key === 'n' && !e.shiftKey) {
        e.preventDefault();
        nativeBridge.newWindow();
      } else if (key === 'w' && !e.shiftKey) {
        e.preventDefault();
        void this.closeTab();
      } else if (key === 's') {
        e.preventDefault();
        void this.saveActiveTab(e.shiftKey);
      } else if (e.altKey && !e.shiftKey && (e.code === 'KeyE' || key === 'e')) {
        e.preventDefault();
        void this.exportActiveTabDocx();
      } else if (key === 'e' && e.shiftKey) {
        e.preventDefault();
        void this.exportActiveTabPdf();
      } else if (key === 'o' && !e.shiftKey) {
        e.preventDefault();
        void this.openFileDialog();
      } else if (key === 'f' && e.shiftKey) {
        e.preventDefault();
        this.toggleImmersiveMode();
      } else if (key === 'f' && !e.shiftKey) {
        e.preventDefault();
        this.toggleFind(true);
      } else if (key === '/') {
        e.preventDefault();
        this.toggleViewMode();
      } else if (key === '\\') {
        e.preventDefault();
        if (e.altKey) {
          this.toggleFormatBar();
        } else {
          this.toggleSidebar();
        }
      } else if (key === 'l' && e.shiftKey) {
        e.preventDefault();
        if (this.viewMode !== 'render') this.setViewMode('render');
        this.mdEditor.toggleTaskList();
      } else if (key === 'd' && e.shiftKey) {
        e.preventDefault();
        this.toggleTheme();
      } else if (key >= '1' && key <= '9' && !e.shiftKey) {
        const idx = Number(key) - 1;
        if (idx < this.tabs.length) {
          e.preventDefault();
          this.selectTab(this.tabs[idx].id);
        }
      }
    });

    window.addEventListener('beforeunload', () => {
      void this.persistSessionNow();
    });
  }

  // ==================== Remote SSH Workspace ====================

  private setSidebarSource(source: 'local' | 'remote'): void {
    const changed = this.sidebarSource !== source;
    this.sidebarSource = source;
    this.elSegSidebarSource.dataset.active = source;
    this.elSegSidebarSource.querySelectorAll<HTMLButtonElement>('[data-source]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.source === source);
    });
    this.elLocalFilesPane.classList.toggle('hidden', source !== 'local');
    this.elRemoteFilesPane.classList.toggle('hidden', source !== 'remote');
    if (changed) {
      const targetPane = source === 'local' ? this.elLocalFilesPane : this.elRemoteFilesPane;
      targetPane.classList.remove('pane-enter');
      void targetPane.offsetWidth;
      targetPane.classList.add('pane-enter');
    }
    if (source === 'remote') {
      void this.refreshSshHosts();
    } else {
      this.toggleSshHostPopover(false);
    }
  }

  private async refreshSshHosts(): Promise<void> {
    this.sshHosts = await nativeBridge.sshListHosts();
    this.renderSshHostBar();
    this.renderSshPins();
    if (this.sshPopoverOpen) {
      this.renderSshHostPopover();
    }
  }

  private getActiveSshHost(): SSHHostInfo | null {
    if (!this.activeSshHostId) return null;
    return this.sshHosts.find((h) => h.id === this.activeSshHostId) ?? null;
  }

  private renderSshHostBar(): void {
    const host = this.getActiveSshHost();
    if (host) {
      this.elSshHostLabel.textContent = host.alias;
      this.elSshHostLed.classList.toggle('connected', host.connected);
      this.elSshHostLed.classList.remove('connecting');
    } else {
      this.elSshHostLabel.textContent = this.t('ssh.selectHost');
      this.elSshHostLed.classList.remove('connected', 'connecting');
    }
  }

  private async toggleSshHostPopover(forceState?: boolean): Promise<void> {
    const next = forceState ?? !this.sshPopoverOpen;
    if (next) {
      this.toggleThemePopover(false);
      this.toggleExportPopover(false);
      await this.refreshSshHosts();
      this.renderSshHostPopover();
      const rect = this.elBtnSshHostPicker.getBoundingClientRect();
      this.elSshHostPopover.style.left = `${Math.max(10, rect.left)}px`;
      this.elSshHostPopover.style.top = `${Math.min(window.innerHeight - 280, rect.bottom + 6)}px`;
    }
    this.sshPopoverOpen = next;
    this.elSshHostPopover.classList.toggle('hidden', !next);
  }

  private renderSshHostPopover(): void {
    this.elSshHostsList.innerHTML = '';
    if (this.sshHosts.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nav-empty';
      empty.textContent = this.t('ssh.noHostHint');
      this.elSshHostsList.appendChild(empty);
      return;
    }

    for (const host of this.sshHosts) {
      const row = document.createElement('div');
      row.className = `ssh-host-row${host.id === this.activeSshHostId ? ' active' : ''}`;

      const led = document.createElement('span');
      led.className = `ssh-led${host.connected ? ' connected' : ''}`;
      row.appendChild(led);

      const meta = document.createElement('div');
      meta.className = 'ssh-host-meta';
      const name = document.createElement('div');
      name.className = 'ssh-host-name';
      name.textContent = host.alias;
      const sub = document.createElement('div');
      sub.className = 'ssh-host-sub';
      const target = `${host.user ? `${host.user}@` : ''}${host.hostName}${host.port !== 22 ? `:${host.port}` : ''}`;
      sub.textContent = host.proxyJump ? `${target} via ${host.proxyJump}` : target;
      meta.appendChild(name);
      meta.appendChild(sub);
      row.appendChild(meta);

      const badges = document.createElement('div');
      badges.className = 'ssh-host-actions';
      const tag = document.createElement('span');
      tag.className = `ssh-host-tag${host.connected ? ' connected' : ''}`;
      tag.textContent = host.connected ? this.t('ssh.connected') : host.source === 'ssh_config' ? 'config' : 'custom';
      badges.appendChild(tag);

      if (host.connected) {
        const disc = document.createElement('button');
        disc.type = 'button';
        disc.className = 'ssh-row-btn';
        disc.title = '断开连接';
        disc.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
        disc.addEventListener('click', (e) => {
          e.stopPropagation();
          void this.disconnectSshHost(host);
        });
        badges.appendChild(disc);
      } else if (host.source === 'custom') {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'ssh-row-btn';
        del.title = '删除主机';
        del.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          const res = await nativeBridge.sshRemoveHost(host.id);
          if (res.hosts) this.sshHosts = res.hosts;
          if (this.activeSshHostId === host.id) {
            this.activeSshHostId = null;
            this.sshEntries = [];
            this.elSshPathBar.classList.add('hidden');
            this.elSshPinsRow.classList.add('hidden');
            this.renderSshTree();
          }
          this.renderSshHostBar();
          this.renderSshHostPopover();
        });
        badges.appendChild(del);
      }

      row.appendChild(badges);
      row.addEventListener('click', () => {
        void this.toggleSshHostPopover(false);
        void this.connectToSshHost(host.id);
      });
      this.elSshHostsList.appendChild(row);
    }
  }

  private async disconnectSshHost(host: SSHHostInfo): Promise<void> {
    await nativeBridge.sshDisconnect(host.id);
    this.showToast(this.t('ssh.disconnected', { host: host.alias }));
    if (this.activeSshHostId === host.id) {
      this.activeSshHostId = null;
      this.sshEntries = [];
      this.elSshPathBar.classList.add('hidden');
      this.elSshPinsRow.classList.add('hidden');
      this.renderSshTree();
    }
    await this.refreshSshHosts();
  }

  private async connectToSshHost(hostId: string, password?: string, saveToKeychain = true): Promise<void> {
    const host = this.sshHosts.find((h) => h.id === hostId);
    const alias = host?.alias || hostId;
    this.activeSshHostId = hostId;
    this.elSshHostLabel.textContent = alias;
    this.elSshHostLed.classList.remove('connected');
    this.elSshHostLed.classList.add('connecting');
    this.showToast(this.t('ssh.connecting', { host: alias }));

    const res = await nativeBridge.sshConnect({ hostId, password, saveToKeychain });
    this.elSshHostLed.classList.remove('connecting');

    if (res.needsPassword) {
      this.openSshPasswordModal(hostId);
      return;
    }

    if (!res.connected) {
      this.elSshHostLed.classList.remove('connected');
      this.showToast(this.t('ssh.connectFail', { err: res.error || 'Unknown error' }));
      return;
    }

    await this.refreshSshHosts();
    this.showToast(this.t('ssh.connectOk', { host: alias }));
    const refreshed = this.getActiveSshHost();
    const startDir =
      refreshed?.defaultPath && refreshed.defaultPath !== '~'
        ? refreshed.defaultPath
        : res.homeDir || '~';
    await this.loadSshDirectory(startDir);
  }

  private async loadSshDirectory(dirPath: string): Promise<void> {
    if (!this.activeSshHostId || this.sshLoadingDir) return;
    this.sshLoadingDir = true;
    this.elBtnSshRefresh.classList.add('spinning');

    const res = await nativeBridge.sshListDir(this.activeSshHostId, dirPath);
    this.sshLoadingDir = false;
    this.elBtnSshRefresh.classList.remove('spinning');

    if (!res.ok) {
      this.showToast(this.t('ssh.connectFail', { err: res.error || 'List failed' }));
      return;
    }

    this.activeSshDir = res.path || dirPath;
    this.sshEntries = res.entries || [];
    this.elSshPathBar.classList.remove('hidden');
    this.elSshCurPath.textContent = this.compactRemotePath(this.activeSshDir);
    this.elSshCurPath.title = this.activeSshDir;
    this.renderSshPins();
    this.renderSshTree();
  }

  private parentRemoteDir(dirPath: string): string {
    const clean = dirPath.replace(/\/+$/, '');
    if (!clean || clean === '/' || clean === '~') return '/';
    const idx = clean.lastIndexOf('/');
    return idx <= 0 ? '/' : clean.slice(0, idx);
  }

  private compactRemotePath(path: string): string {
    if (path.length <= 28) return path;
    const parts = path.split('/').filter(Boolean);
    if (parts.length <= 2) return path;
    return `…/${parts.slice(-2).join('/')}`;
  }

  private renderSshPins(): void {
    const host = this.getActiveSshHost();
    const pins = host?.pinnedDirs || [];
    const isPinnedCur = pins.includes(this.activeSshDir);
    this.elBtnSshPinCur.classList.toggle('pinned', isPinnedCur);
    this.elBtnSshPinCur.title = isPinnedCur ? '取消收藏当前目录' : '收藏当前目录';

    this.elSshPinsRow.innerHTML = '';
    if (!host || pins.length === 0) {
      this.elSshPinsRow.classList.add('hidden');
      return;
    }
    this.elSshPinsRow.classList.remove('hidden');
    for (const dir of pins) {
      const chip = document.createElement('div');
      chip.className = `ssh-pin-chip${dir === this.activeSshDir ? ' active' : ''}`;
      chip.title = dir;

      const labelBtn = document.createElement('button');
      labelBtn.type = 'button';
      labelBtn.className = 'ssh-pin-jump';
      const base = dir === '~' ? '~' : dir.split('/').filter(Boolean).pop() || '/';
      labelBtn.innerHTML = `<svg class="ssh-pin-star" width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg><span></span>`;
      labelBtn.querySelector('span')!.textContent = base;
      labelBtn.addEventListener('click', () => void this.loadSshDirectory(dir));
      chip.appendChild(labelBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ssh-pin-del';
      delBtn.title = '移除收藏';
      delBtn.innerHTML = `<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.togglePinSshDir(dir);
      });
      chip.appendChild(delBtn);

      this.elSshPinsRow.appendChild(chip);
    }
  }

  private async togglePinCurrentSshDir(): Promise<void> {
    if (!this.activeSshDir) return;
    await this.togglePinSshDir(this.activeSshDir);
  }

  private async togglePinSshDir(dirPath: string): Promise<void> {
    if (!this.activeSshHostId || !dirPath) return;
    const res = await nativeBridge.sshTogglePin(this.activeSshHostId, dirPath);
    if (res.ok) {
      const host = this.getActiveSshHost();
      if (host && res.pinnedDirs) {
        host.pinnedDirs = res.pinnedDirs;
      }
      this.renderSshPins();
    }
  }

  private renderSshTree(): void {
    this.elSshTreeList.innerHTML = '';
    if (!this.activeSshHostId) {
      const empty = document.createElement('div');
      empty.className = 'nav-empty';
      empty.textContent = this.t('ssh.noHostHint');
      this.elSshTreeList.appendChild(empty);
      return;
    }

    if (this.sshEntries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nav-empty';
      empty.textContent = this.t('ssh.emptyDir');
      this.elSshTreeList.appendChild(empty);
      return;
    }

    const activeTab = this.getActiveTab();
    for (const entry of this.sshEntries) {
      const isActiveFile =
        !entry.isDir &&
        activeTab?.remote?.hostId === this.activeSshHostId &&
        activeTab?.remote?.remotePath === entry.path;

      const row = document.createElement('div');
      row.className = `ssh-tree-item${entry.isDir ? ' is-dir' : ''}${isActiveFile ? ' active' : ''}`;
      row.title = entry.path;

      const icon = document.createElement('span');
      icon.className = 'ssh-tree-icon';
      icon.innerHTML = entry.isDir
        ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`
        : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;
      row.appendChild(icon);

      const label = document.createElement('span');
      label.className = 'nav-item-text';
      label.textContent = entry.name;
      row.appendChild(label);

      row.addEventListener('click', () => {
        if (entry.isDir) {
          void this.loadSshDirectory(entry.path);
        } else {
          void this.openRemoteMarkdownFile(entry);
        }
      });
      this.elSshTreeList.appendChild(row);
    }
  }

  private async openRemoteMarkdownFile(entry: SSHDirEntry): Promise<void> {
    if (!this.activeSshHostId) return;
    const host = this.getActiveSshHost();
    const hostAlias = host?.alias || this.activeSshHostId;

    const existing = this.tabs.find(
      (t) => t.remote?.hostId === this.activeSshHostId && t.remote?.remotePath === entry.path,
    );
    if (existing) {
      this.selectTab(existing.id);
      this.renderSshTree();
      return;
    }

    const res = await nativeBridge.sshReadFile(this.activeSshHostId, entry.path);
    if (!res.ok || typeof res.content !== 'string') {
      this.showToast(this.t('ssh.connectFail', { err: res.error || 'Read failed' }));
      return;
    }

    this.syncActiveTabContentFromEditor();
    const remoteRef = {
      hostId: this.activeSshHostId,
      hostAlias,
      remotePath: res.remotePath || entry.path,
      mtime: res.mtime ?? 0,
    };

    const current = this.getActiveTab();
    if (this.tabs.length === 1 && current.isDraft && !current.remote && current.content.trim() === '') {
      current.title = res.title || entry.name;
      current.filePath = null;
      current.content = res.content;
      current.savedContent = res.content;
      current.isDraft = false;
      current.remote = remoteRef;
      this.activeTabId = current.id;
    } else {
      const tab: NoteTab = {
        id: `tab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: res.title || entry.name,
        filePath: null,
        content: res.content,
        savedContent: res.content,
        isDraft: false,
        scrollTop: 0,
        remote: remoteRef,
      };
      this.tabs.push(tab);
      this.activeTabId = tab.id;
    }

    this.loadActiveTabIntoEditor();
    this.renderChrome();
    this.renderSshTree();
    this.scheduleSaveSession();
  }

  private async saveRemoteTab(tab: NoteTab, force: boolean): Promise<boolean> {
    if (!tab.remote) return false;
    const res = await nativeBridge.sshWriteFile({
      hostId: tab.remote.hostId,
      path: tab.remote.remotePath,
      content: tab.content,
      expectedMtime: tab.remote.mtime,
      force,
    });

    if (res.conflict) {
      this.showToast(
        this.t('ssh.saveConflictToast'),
        this.t('ssh.forceOverwrite'),
        () => void this.saveRemoteTab(tab, true),
      );
      return false;
    }

    if (!res.saved) {
      this.showToast(this.t('ssh.connectFail', { err: res.error || 'Write failed' }));
      return false;
    }

    tab.remote.mtime = res.mtime ?? tab.remote.mtime;
    tab.savedContent = tab.content;
    this.renderChrome();
    this.updateStatusBar();
    this.scheduleSaveSession();
    this.showToast(this.t('ssh.savedRemote', { name: tab.title }));
    return true;
  }

  private async createNewRemoteMarkdown(): Promise<void> {
    if (!this.activeSshHostId) return;
    const raw = window.prompt(this.t('ssh.newFilePrompt'), 'untitled.md');
    if (!raw || !raw.trim()) return;
    const res = await nativeBridge.sshCreateFile(this.activeSshHostId, this.activeSshDir, raw.trim());
    if (!res.ok || !res.remotePath) {
      this.showToast(this.t('ssh.connectFail', { err: res.error || 'Create failed' }));
      return;
    }
    await this.loadSshDirectory(this.activeSshDir);
    await this.openRemoteMarkdownFile({
      name: res.title || raw.trim(),
      path: res.remotePath,
      isDir: false,
      mtime: res.mtime ?? 0,
    });
  }

  private openSshAddModal(): void {
    this.sshModalMode = 'add';
    this.elSshModalTitle.textContent = this.t('ssh.modalAddTitle');
    this.elSshAddForm.classList.remove('hidden');
    this.elSshPwForm.classList.add('hidden');
    this.elSshAddForm.reset();
    this.elSshInPort.value = '22';
    this.elSshInDir.value = '~';
    this.elSshModalOverlay.classList.remove('hidden');
    this.elSshInAlias.focus();
  }

  private openSshPasswordModal(hostId: string): void {
    const host = this.sshHosts.find((h) => h.id === hostId);
    this.sshModalMode = 'password';
    this.pendingPwHostId = hostId;
    this.elSshModalTitle.textContent = this.t('ssh.modalPwTitle');
    this.elSshPwDesc.textContent = host
      ? `${host.alias} (${host.user ? `${host.user}@` : ''}${host.hostName})`
      : hostId;
    this.elSshPwInput.value = '';
    this.elSshPwSave.checked = true;
    this.elSshAddForm.classList.add('hidden');
    this.elSshPwForm.classList.remove('hidden');
    this.elSshModalOverlay.classList.remove('hidden');
    this.elSshPwInput.focus();
  }

  private closeSshModal(): void {
    this.sshModalMode = 'none';
    this.pendingPwHostId = null;
    this.elSshModalOverlay.classList.add('hidden');
    this.elSshPwInput.value = '';
    this.elSshInPw.value = '';
  }

  private async submitSshAddForm(): Promise<void> {
    const alias = this.elSshInAlias.value.trim();
    const hostName = this.elSshInHost.value.trim();
    const user = this.elSshInUser.value.trim();
    const port = Number(this.elSshInPort.value) || 22;
    const proxyJump = this.elSshInJump.value.trim();
    const defaultPath = this.elSshInDir.value.trim() || '~';
    const identityFile = this.elSshInKey.value.trim();
    const password = this.elSshInPw.value;

    if (!alias || !hostName) return;

    const res = await nativeBridge.sshSaveHost({
      alias,
      hostName,
      user,
      port,
      proxyJump,
      defaultPath,
      identityFile,
      password: password || undefined,
    });
    this.closeSshModal();
    if (res.ok && res.hostId) {
      if (res.hosts) this.sshHosts = res.hosts;
      this.renderSshHostBar();
      await this.connectToSshHost(res.hostId, password || undefined, Boolean(password));
    }
  }

  private async submitSshPwForm(): Promise<void> {
    const hostId = this.pendingPwHostId;
    const pw = this.elSshPwInput.value;
    const save = this.elSshPwSave.checked;
    this.closeSshModal();
    if (hostId && pw) {
      await this.connectToSshHost(hostId, pw, save);
    }
  }

  private updateLiveWatchUI(): void {
    const tab = this.getActiveTab();
    if (!tab?.remote) {
      this.elBtnLiveWatch.classList.add('hidden');
      this.elBtnLiveWatch.classList.remove('active');
      return;
    }
    const enabled = this.liveWatchTabs.has(tab.id);
    this.elBtnLiveWatch.classList.remove('hidden');
    this.elBtnLiveWatch.classList.toggle('active', enabled);
    this.elLiveWatchLabel.textContent = enabled ? this.t('ssh.liveWatchOn') : this.t('ssh.liveWatch');
  }

  private toggleLiveWatch(): void {
    const tab = this.getActiveTab();
    if (!tab?.remote) return;
    if (this.liveWatchTabs.has(tab.id)) {
      this.liveWatchTabs.delete(tab.id);
    } else {
      this.liveWatchTabs.add(tab.id);
      void this.pollActiveRemoteTab();
    }
    this.updateLiveWatchUI();
  }

  private startLiveWatchLoop(): void {
    if (this.liveWatchTimer) return;
    this.liveWatchTimer = window.setInterval(() => {
      void this.pollActiveRemoteTab();
    }, 2500);
  }

  private async pollActiveRemoteTab(): Promise<void> {
    if (this.liveWatchPolling) return;
    const tab = this.getActiveTab();
    if (!tab?.remote || !this.liveWatchTabs.has(tab.id)) return;

    this.liveWatchPolling = true;
    try {
      const stat = await nativeBridge.sshStatFile(tab.remote.hostId, tab.remote.remotePath);
      if (!stat.ok || typeof stat.mtime !== 'number') return;
      if (stat.mtime <= tab.remote.mtime) return;

      if (this.isDirty(tab)) {
        tab.remote.mtime = stat.mtime;
        this.showToast(
          this.t('ssh.remoteConflictToast'),
          this.t('ssh.reload'),
          () => void this.reloadRemoteTab(tab),
        );
      } else {
        await this.reloadRemoteTab(tab);
      }
    } finally {
      this.liveWatchPolling = false;
    }
  }

  private async reloadRemoteTab(tab: NoteTab): Promise<void> {
    if (!tab.remote) return;
    const res = await nativeBridge.sshReadFile(tab.remote.hostId, tab.remote.remotePath);
    if (!res.ok || typeof res.content !== 'string') return;
    tab.content = res.content;
    tab.savedContent = res.content;
    tab.remote.mtime = res.mtime ?? tab.remote.mtime;

    if (tab.id === this.activeTabId) {
      const scrollTop = this.elEditorScroll.scrollTop;
      this.loadActiveTabIntoEditor();
      this.elEditorScroll.scrollTop = scrollTop;
    }
    this.renderChrome();
    this.showToast(this.t('ssh.remoteSynced'));
  }

  // ==================== Auto-Update (GitHub Releases) ====================

  private scheduleSilentUpdateCheck(): void {
    if (!isNativeApp()) return;
    const key = 'sevenNote.lastAutoUpdateCheck';
    const last = Number(localStorage.getItem(key) || '0');
    const twelveHours = 12 * 60 * 60 * 1000;
    if (Date.now() - last < twelveHours) return;
    window.setTimeout(() => {
      localStorage.setItem(key, String(Date.now()));
      void this.checkForUpdates(false);
    }, 4500);
  }

  private resolvePosixPath(baseFile: string, relPath: string): string {
    const cleanRel = (() => {
      try {
        return decodeURIComponent(relPath);
      } catch {
        return relPath;
      }
    })();
    if (cleanRel.startsWith('/')) return cleanRel;
    const baseDir = baseFile.includes('/') ? baseFile.slice(0, baseFile.lastIndexOf('/')) : '';
    const combined = baseDir ? `${baseDir}/${cleanRel}` : cleanRel;
    const stack: string[] = [];
    for (const part of combined.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') stack.pop();
      else stack.push(part);
    }
    return `/${stack.join('/')}`;
  }

  private async handleOpenLink(rawHref: string): Promise<void> {
    const href = rawHref.trim();
    if (!href) return;

    // 1. In-document heading anchor (#section)
    if (href.startsWith('#')) {
      if (!this.mdEditor.scrollToHeadingAnchor(href)) {
        this.showToast(this.t('link.anchorNotFound', { anchor: href }));
      }
      return;
    }

    // 2. External web / mailto / tel links
    if (/^(https?:|mailto:|tel:)/i.test(href)) {
      nativeBridge.openExternalUrl(href);
      return;
    }
    if (/^www\./i.test(href)) {
      nativeBridge.openExternalUrl(`https://${href}`);
      return;
    }

    // 3. Relative or local/remote file links (with optional #anchor)
    const hashIdx = href.indexOf('#');
    const pathPart = (hashIdx >= 0 ? href.slice(0, hashIdx) : href).trim();
    const anchorPart = hashIdx >= 0 ? href.slice(hashIdx) : '';
    if (!pathPart) {
      if (anchorPart) this.mdEditor.scrollToHeadingAnchor(anchorPart);
      return;
    }

    const active = this.getActiveTab();

    // 3A. Remote SSH file relative navigation
    if (active.remote) {
      const targetRemotePath = this.resolvePosixPath(active.remote.remotePath, pathPart);
      const existing = this.tabs.find(
        (t) => t.remote?.hostId === active.remote!.hostId && t.remote?.remotePath === targetRemotePath,
      );
      if (existing) {
        this.selectTab(existing.id);
        if (anchorPart) {
          window.setTimeout(() => this.mdEditor.scrollToHeadingAnchor(anchorPart), 40);
        }
        return;
      }

      const res = await nativeBridge.sshReadFile(active.remote.hostId, targetRemotePath);
      if (!res.ok || typeof res.content !== 'string') {
        this.showToast(this.t('link.notFound', { path: pathPart }));
        return;
      }
      this.syncActiveTabContentFromEditor();
      const tabId = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const newTab: NoteTab = {
        id: tabId,
        title: res.title || targetRemotePath.split('/').pop() || 'README.md',
        filePath: null,
        remote: {
          hostId: active.remote.hostId,
          hostAlias: active.remote.hostAlias,
          remotePath: res.remotePath || targetRemotePath,
          mtime: res.mtime ?? 0,
        },
        content: res.content,
        savedContent: res.content,
        isDraft: false,
        scrollTop: 0,
      };
      this.tabs.push(newTab);
      this.activeTabId = newTab.id;
      this.loadActiveTabIntoEditor();
      this.renderChrome();
      this.scheduleSaveSession();
      if (anchorPart) {
        window.setTimeout(() => this.mdEditor.scrollToHeadingAnchor(anchorPart), 40);
      }
      return;
    }

    // 3B. Local file navigation (opens .md/.txt in a 7note tab, other files/folders natively)
    const res = await nativeBridge.openLocalPath(pathPart, active.filePath);
    if (res.ok && res.file) {
      this.openExternalFiles([res.file]);
      if (anchorPart) {
        window.setTimeout(() => this.mdEditor.scrollToHeadingAnchor(anchorPart), 40);
      }
    } else if (res.ok && res.openedExternally) {
      // Opened in default macOS app / Finder
    } else if (res.needsBaseFile) {
      this.showToast(this.t('link.needsSave'));
    } else {
      this.showToast(this.t('link.notFound', { path: pathPart }));
    }
  }

  private async checkForUpdates(manual: boolean): Promise<void> {
    if (manual) {
      this.elBtnCheckUpdates.disabled = true;
      this.elBtnCheckUpdates.textContent = this.t('about.checking');
    }
    const res = await nativeBridge.checkUpdates();
    if (manual) {
      this.elBtnCheckUpdates.disabled = false;
      this.elBtnCheckUpdates.textContent = this.t('about.checkUpdate');
    }

    if (!res.ok) {
      if (manual) {
        this.showToast(
          this.t('update.checkFailed', { err: res.error || 'Network error' }),
          this.t('update.openReleases'),
          () => nativeBridge.openExternalUrl('https://github.com/Z7777777ZZ/7note/releases'),
        );
      }
      return;
    }

    if (res.hasUpdate && res.latestVersion) {
      this.openUpdateModal(res);
    } else if (manual) {
      this.showToast(this.t('update.upToDate', { v: res.currentVersion || '1.0.0' }));
    }
  }

  private openUpdateModal(info: UpdateCheckResult): void {
    this.pendingUpdate = info;
    this.updateModalOpen = true;
    this.updateDownloading = false;
    this.closeSettings();
    this.elUpdateCurVer.textContent = `v${info.currentVersion || '1.0.0'}`;
    this.elUpdateNewVer.textContent = `v${info.latestVersion || ''}`;
    this.elUpdateNotes.textContent = (info.notes || '').trim() || this.t('update.noNotes');
    this.elUpdateProgressWrap.classList.add('hidden');
    this.elUpdateProgressBar.style.width = '0%';
    this.elBtnUpdateInstall.disabled = false;
    this.elBtnUpdateInstall.textContent = info.canAutoInstall ? this.t('update.install') : this.t('update.openPage');
    this.elUpdateModalOverlay.classList.remove('hidden');
  }

  private closeUpdateModal(): void {
    if (!this.updateModalOpen) return;
    if (this.updateDownloading) {
      void nativeBridge.cancelUpdate();
      this.updateDownloading = false;
    }
    this.updateModalOpen = false;
    this.elUpdateModalOverlay.classList.add('hidden');
  }

  private handleUpdateProgress(ratio: number): void {
    const pct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
    this.elUpdateProgressBar.style.width = `${pct}%`;
    this.elUpdateProgressText.textContent =
      pct >= 100 ? this.t('update.installing') : this.t('update.downloading', { pct });
  }

  private async startInstallUpdate(): Promise<void> {
    const info = this.pendingUpdate;
    if (!info?.downloadUrl || this.updateDownloading) return;

    this.updateDownloading = true;
    this.elBtnUpdateInstall.disabled = true;
    this.elUpdateProgressWrap.classList.remove('hidden');
    this.elUpdateProgressBar.style.width = '4%';
    this.elUpdateProgressText.textContent = this.t('update.downloading', { pct: 0 });

    const res = await nativeBridge.installUpdate({
      downloadUrl: info.downloadUrl,
      sha256: info.sha256,
      htmlUrl: info.htmlUrl,
    });

    this.updateDownloading = false;
    if (res.restarting) {
      this.elUpdateProgressBar.style.width = '100%';
      this.elUpdateProgressText.textContent = this.t('update.installing');
    } else if (res.openedBrowser) {
      this.closeUpdateModal();
    } else {
      this.elBtnUpdateInstall.disabled = false;
      this.elUpdateProgressWrap.classList.add('hidden');
      this.showToast(this.t('update.installFailed', { err: res.error || 'Unknown error' }));
    }
  }

  private bindNativeCommands(): void {
    window.__sevenNoteCommand = (cmd: NativeCommand) => {
      switch (cmd.type) {
        case 'newTab':
          this.newTab();
          break;
        case 'closeTab':
          void this.closeTab();
          break;
        case 'save':
          void this.saveActiveTab(false);
          break;
        case 'saveAs':
          void this.saveActiveTab(true);
          break;
        case 'exportPdf':
          void this.exportActiveTabPdf();
          break;
        case 'exportDocx':
          void this.exportActiveTabDocx();
          break;
        case 'openFile':
          void this.openFileDialog();
          break;
        case 'openFiles':
          if (Array.isArray(cmd.payload)) {
            this.openExternalFiles(cmd.payload as Array<{ filePath: string; title: string; content: string }>);
          }
          break;
        case 'openSettings':
          this.openSettings('appearance');
          break;
        case 'checkUpdates':
          void this.checkForUpdates(true);
          break;
        case 'updateProgress':
          if (typeof cmd.payload === 'number') {
            this.handleUpdateProgress(cmd.payload);
          }
          break;
        case 'toggleSidebar':
          this.toggleSidebar();
          break;
        case 'toggleFormatBar':
          this.toggleFormatBar();
          break;
        case 'toggleImmersive':
          this.toggleImmersiveMode();
          break;
        case 'toggleMode':
          this.toggleViewMode();
          break;
        case 'toggleTheme':
          this.toggleTheme();
          break;
        case 'setTheme':
          if (typeof cmd.payload === 'string') {
            this.setTheme(cmd.payload);
          }
          break;
        case 'syncPreferences':
          if (cmd.payload && typeof cmd.payload === 'object') {
            const p = cmd.payload as Partial<PersistedSession>;
            if (p.theme) this.applyTheme(resolveTheme(p.theme).id);
            if (p.fontSize) this.fontSize = p.fontSize;
            if (p.editorWidth) this.editorWidth = p.editorWidth;
            if (typeof p.autoSaveFiles === 'boolean') this.autoSaveFiles = p.autoSaveFiles;
            if (typeof p.docxFirstLineIndent === 'boolean') this.docxFirstLineIndent = p.docxFirstLineIndent;
            if (typeof p.docxStripColors === 'boolean') this.docxStripColors = p.docxStripColors;
            if (p.language === 'zh' || p.language === 'en') {
              this.language = p.language;
              this.applyLanguage();
            }
            this.applyTypographySettings();
          }
          break;
        case 'toggleFind':
          this.toggleFind(true);
          break;
        case 'insertTable':
          if (this.viewMode !== 'render') this.setViewMode('render');
          this.mdEditor.insertTable();
          break;
        case 'toggleTaskList':
          if (this.viewMode !== 'render') this.setViewMode('render');
          this.mdEditor.toggleTaskList();
          break;
        case 'undo':
          if (this.viewMode === 'render') {
            this.mdEditor.editor.commands.undo();
          } else {
            document.execCommand('undo');
          }
          break;
        case 'redo':
          if (this.viewMode === 'render') {
            this.mdEditor.editor.commands.redo();
          } else {
            document.execCommand('redo');
          }
          break;
        case 'flushSession':
          void this.persistSessionNow();
          break;
        case 'selectTabIndex':
          if (typeof cmd.payload === 'number' && cmd.payload >= 0 && cmd.payload < this.tabs.length) {
            this.selectTab(this.tabs[cmd.payload].id);
          }
          break;
      }
    };
  }
}

new SevenNoteApp();
