import type { TFile, TFolder } from "obsidian";
import {
  DEFAULT_FOLDER_FOCUS_SETTINGS,
  FolderFocusSettings,
} from "./focus/types";

export type SupportedFileKind = "markdown" | "canvas" | "sheet" | "pdf" | "other";

export type ViewMode = "auto" | "folder-cards" | "note-outline" | "mindmap";

export type OutlineDepth = 0 | 1 | 2 | 3;

export type CardDensity = "compact" | "normal" | "wide";

export type SortMode = "name-asc" | "mtime-desc";

export type FilterMatchMode = "hide" | "highlight";

export interface HeadingItem {
  heading: string;
  level: number;
  line: number;
}

export interface PropertyBadge {
  key: string;
  value: string;
}

export interface PropertyValueCount {
  value: string;
  count: number;
}

export interface PropertyOptionGroup {
  key: string;
  totalCount: number;
  values: PropertyValueCount[];
}

export interface FileNode {
  file: TFile;
  path: string;
  folderPath: string;
  name: string;
  displayName: string;
  kind: SupportedFileKind;
  isEntryNote: boolean;
  headings: HeadingItem[];
  tags: string[];
  frontmatterBadges: PropertyBadge[];
  /** 用于筛选 Popover 的完整规范化 YAML 属性键值对 */
  properties: Record<string, string[]>;
  mtime: number;
}

export interface FolderNode {
  folder: TFolder;
  path: string;
  name: string;
  directFiles: FileNode[];
  subfolders: FolderNode[];
  totalFileCount: number;
  totalSubfolderCount: number;
}

export interface FilteredFileNode extends FileNode {
  matchedHeadingLines: number[];
  matchedSelf: boolean;
  isFilterMatch: boolean;
}

export interface FilteredFolderNode {
  folder: TFolder;
  path: string;
  name: string;
  directFiles: FilteredFileNode[];
  subfolders: FilteredFolderNode[];
  totalFileCount: number;
  totalSubfolderCount: number;
  matchedFolderName: boolean;
  matchedFileCount: number;
  hasFilterMatch: boolean;
}

export interface FilterCriteria {
  query: string;
  enabledKinds: Record<SupportedFileKind, boolean>;
  selectedTag: string;
  selectedPropertyKey: string;
  selectedPropertyValue: string;
  showEmptyFolders: boolean;
  matchMode: FilterMatchMode;
}

export interface TagCountItem {
  tag: string;
  count: number;
}

export interface VaultLensSettings {
  excludedFolders: string[];
  entryPrefixes: string[];
  maxItemsPerFolderCard: number;
  maxHeadingsPerNoteCard: number;
  defaultOutlineDepth: OutlineDepth;
  defaultViewMode: ViewMode;
  cardDensity: CardDensity;
  sortMode: SortMode;
  enabledFileKinds: Record<SupportedFileKind, boolean>;
  displayProperties: string[];
  showEmptyFolders: boolean;
  enableMouseSideButtonUp: boolean;
  folderFocus: FolderFocusSettings;
}

export interface VaultLensViewState {
  focusedFolderPath: string;
  viewMode: ViewMode;
  outlineDepth: OutlineDepth;
  mindmapHeadingDepth: OutlineDepth;
  cardDensity: CardDensity;
  enabledKinds: Record<SupportedFileKind, boolean>;
  selectedTag: string;
  selectedPropertyKey: string;
  selectedPropertyValue: string;
  filterMatchMode: FilterMatchMode;
  drawerOpen: boolean;
  expandedDrawerFolders: string[];
  expandedFolderCards: string[];
  expandedFileOutlines: string[];
  collapsedCardPaths: string[];
  pinnedStripCollapsed: boolean;
  pinnedFolders: string[];
}

export interface VaultLensPersistedData {
  settings: VaultLensSettings;
  viewState: VaultLensViewState;
}

export const DEFAULT_SETTINGS: VaultLensSettings = {
  excludedFolders: ["90 附件与归档", "80 系统与AI配置", "40 参考资料"],
  entryPrefixes: ["- ", "-"],
  maxItemsPerFolderCard: 10,
  maxHeadingsPerNoteCard: 16,
  defaultOutlineDepth: 2,
  defaultViewMode: "auto",
  cardDensity: "normal",
  sortMode: "name-asc",
  enabledFileKinds: {
    markdown: true,
    canvas: true,
    sheet: true,
    pdf: true,
    other: false,
  },
  displayProperties: ["status", "type", "category", "状态", "类型", "阶段"],
  showEmptyFolders: false,
  enableMouseSideButtonUp: true,
  folderFocus: { ...DEFAULT_FOLDER_FOCUS_SETTINGS },
};

export const DEFAULT_VIEW_STATE: VaultLensViewState = {
  focusedFolderPath: "",
  viewMode: "auto",
  outlineDepth: 2,
  mindmapHeadingDepth: 0,
  cardDensity: "normal",
  enabledKinds: {
    markdown: true,
    canvas: true,
    sheet: true,
    pdf: true,
    other: false,
  },
  selectedTag: "",
  selectedPropertyKey: "",
  selectedPropertyValue: "",
  filterMatchMode: "hide",
  drawerOpen: false,
  expandedDrawerFolders: [],
  expandedFolderCards: [],
  expandedFileOutlines: [],
  collapsedCardPaths: [],
  pinnedStripCollapsed: false,
  pinnedFolders: [],
};

export const FILE_KIND_LABELS: Record<SupportedFileKind, string> = {
  markdown: "笔记",
  canvas: "画布",
  sheet: "表格",
  pdf: "PDF",
  other: "其他",
};
