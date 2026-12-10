export type ThemeId =
  | 'editorial-light'
  | 'light'
  | 'sage-light'
  | 'editorial-dark'
  | 'dark'
  | 'nord-dark';

export type ThemeAppearance = 'light' | 'dark';
export type EditorViewMode = 'render' | 'source';
export type EditorFontSize = 'compact' | 'standard' | 'large';
export type EditorWidth = 'narrow' | 'standard' | 'wide';
export type AppLanguage = 'zh' | 'en';

export interface RemoteFileRef {
  hostId: string;
  hostAlias: string;
  remotePath: string;
  mtime: number;
}

export interface SSHHostInfo {
  id: string;
  alias: string;
  hostName: string;
  user: string;
  port: number;
  identityFile: string;
  proxyJump: string;
  defaultPath: string;
  pinnedDirs: string[];
  source: 'ssh_config' | 'custom';
  hasKeychainPassword: boolean;
  connected: boolean;
}

export interface SSHDirEntry {
  name: string;
  path: string;
  isDir: boolean;
  mtime: number;
}

export interface NoteTab {
  id: string;
  title: string;
  filePath: string | null;
  remote?: RemoteFileRef | null;
  content: string;
  savedContent: string;
  isDraft: boolean;
  scrollTop: number;
}

export interface OutlineItem {
  id: string;
  level: number;
  text: string;
  pos: number;
}

export interface PersistedSession {
  windowId?: string;
  windowCount?: number;
  freshWindow?: boolean;
  activeTabId: string | null;
  sidebarOpen: boolean;
  formatBarOpen?: boolean;
  immersiveMode?: boolean;
  outlineCollapsed?: boolean;
  filesCollapsed?: boolean;
  theme: ThemeId;
  fontSize?: EditorFontSize;
  editorWidth?: EditorWidth;
  autoSaveFiles?: boolean;
  docxFirstLineIndent?: boolean;
  docxStripColors?: boolean;
  language?: AppLanguage;
  tabs?: Array<{
    id: string;
    title: string;
    filePath: string | null;
    remote?: RemoteFileRef | null;
    content: string;
    savedContent: string;
    isDraft: boolean;
  }>;
}

export interface AppSettingsInfo {
  notesDir: string;
  pdfDir: string;
  docxDir: string;
  isDefaultMarkdownApp: boolean;
  defaultAppName: string;
  appVersion: string;
}

export interface FormattingState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  textColor: string | null;
  highlight: string | null;
}

export interface CopiedFormat {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  textColor: string | null;
  highlight: string | null;
  blockType: 'heading' | 'paragraph';
  headingLevel: 1 | 2 | 3 | 4 | 5 | 6 | null;
}

export interface DocxExportOptions {
  firstLineIndent: boolean;
  stripColors: boolean;
}

export interface UpdateCheckResult {
  ok: boolean;
  hasUpdate?: boolean;
  currentVersion?: string;
  latestVersion?: string;
  notes?: string;
  publishedAt?: string;
  downloadUrl?: string;
  htmlUrl?: string;
  assetName?: string;
  sha256?: string;
  canAutoInstall?: boolean;
  error?: string;
}

export interface NativeCommand {
  type:
    | 'newTab'
    | 'closeTab'
    | 'save'
    | 'saveAs'
    | 'exportPdf'
    | 'exportDocx'
    | 'openFile'
    | 'openFiles'
    | 'openSettings'
    | 'checkUpdates'
    | 'updateProgress'
    | 'toggleSidebar'
    | 'toggleFormatBar'
    | 'toggleImmersive'
    | 'toggleMode'
    | 'toggleTheme'
    | 'setTheme'
    | 'syncPreferences'
    | 'toggleFind'
    | 'insertTable'
    | 'toggleTaskList'
    | 'undo'
    | 'redo'
    | 'flushSession'
    | 'selectTabIndex';
  payload?: unknown;
}
