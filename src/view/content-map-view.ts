import { HoverPopover, ItemView, WorkspaceLeaf, debounce } from "obsidian";
import type VaultLensPlugin from "../main";
import type {
  CardDensity,
  FolderNode,
  OutlineDepth,
  SupportedFileKind,
  ViewMode,
} from "../types";
import { FilterEngine } from "../core/filter-engine";
import { bindMouseBackGoUp } from "../core/mouse-nav";
import { PinyinMatcher } from "../core/pinyin-matcher";
import { getParentFolderPath, normalizeFolderPath } from "../core/sort-utils";
import { VaultIndexer } from "../core/vault-indexer";
import { TopicDrawerRenderer } from "./drawer-renderer";
import { renderFolderCardsView } from "./folder-card-renderer";
import { computeMasonryColumnCount } from "./masonry-layout";
import { NewNoteModal } from "./new-note-modal";
import { renderNoteOutlineView } from "./note-card-renderer";
import { ToolbarController } from "./toolbar-renderer";
import { VIEW_TYPE_VAULT_LENS } from "./ui-helpers";

export class ContentMapView extends ItemView {
  public hoverPopover: HoverPopover | null = null;

  private plugin: VaultLensPlugin;
  private indexer: VaultIndexer;
  private pinyinMatcher: PinyinMatcher;
  private filterEngine: FilterEngine;

  private drawerRenderer: TopicDrawerRenderer | null = null;
  private toolbar: ToolbarController | null = null;
  private bodyEl: HTMLElement | null = null;
  private footerEl: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private unsubscribeBridge: (() => void) | null = null;
  private unbindMouseBack: (() => void) | null = null;

  private rootTree: FolderNode | null = null;
  private searchQuery = "";
  private lastMeasuredWidth = 0;
  private lastColumnCount = 0;
  private scheduleRebuild: () => void;

  constructor(leaf: WorkspaceLeaf, plugin: VaultLensPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.indexer = new VaultIndexer(this.app);
    this.pinyinMatcher = new PinyinMatcher();
    this.filterEngine = new FilterEngine(this.pinyinMatcher);

    this.scheduleRebuild = debounce(
      () => {
        this.rebuildAndRender();
      },
      300,
      true
    );
  }

  public getViewType(): string {
    return VIEW_TYPE_VAULT_LENS;
  }

  public getDisplayText(): string {
    return "Vault-Lens";
  }

  public getIcon(): string {
    return "layout-grid";
  }

  public async onOpen(): Promise<void> {
    const rootEl = this.contentEl;
    rootEl.empty();
    rootEl.addClass("vl-view-root");

    // 主工作区：左侧可折叠快选抽屉 + 右侧内容画布
    const shellEl = rootEl.createDiv({ cls: "vl-shell" });
    const drawerEl = shellEl.createDiv({ cls: "vl-drawer" });
    const mainPaneEl = shellEl.createDiv({ cls: "vl-main-pane" });

    this.drawerRenderer = new TopicDrawerRenderer(drawerEl, {
      onSelectFolder: (folderPath) => this.focusFolder(folderPath),
      onToggleExpand: (folderPath) => this.toggleDrawerFolderExpand(folderPath),
      onUnpinFolder: (folderPath) => this.togglePinFolder(folderPath),
      onCloseDrawer: () => this.toggleDrawer(false),
    });

    this.toolbar = new ToolbarController(mainPaneEl, {
      onToggleDrawer: () => this.toggleDrawer(),
      onNavigateFolder: (folderPath) => this.focusFolder(folderPath),
      onTogglePinCurrent: () => {
        const current = this.plugin.viewState.focusedFolderPath;
        if (current) this.togglePinFolder(current);
      },
      onViewModeChange: (mode: ViewMode) => {
        this.plugin.viewState.viewMode = mode;
        void this.plugin.savePersistedData();
        this.renderFromCache();
      },
      onOutlineDepthChange: (depth: OutlineDepth) => {
        this.plugin.viewState.outlineDepth = depth;
        void this.plugin.savePersistedData();
        this.renderFromCache();
      },
      onDensityChange: (density: CardDensity) => {
        this.plugin.viewState.cardDensity = density;
        this.plugin.settings.cardDensity = density;
        void this.plugin.savePersistedData();
        this.renderFromCache();
      },
      onQueryChange: (query: string) => {
        this.searchQuery = query;
        this.renderFromCache();
      },
      onToggleFileKind: (kind: SupportedFileKind) => {
        this.plugin.viewState.enabledKinds[kind] =
          !this.plugin.viewState.enabledKinds[kind];
        void this.plugin.savePersistedData();
        this.renderFromCache();
      },
      onTagChange: (tag: string) => {
        this.plugin.viewState.selectedTag = tag;
        void this.plugin.savePersistedData();
        this.renderFromCache();
      },
      onPropertyFilterChange: (key: string, value: string) => {
        this.plugin.viewState.selectedPropertyKey = key;
        this.plugin.viewState.selectedPropertyValue = value;
        void this.plugin.savePersistedData();
        this.renderFromCache();
      },
      onResetFilters: () => {
        this.plugin.viewState.selectedTag = "";
        this.plugin.viewState.selectedPropertyKey = "";
        this.plugin.viewState.selectedPropertyValue = "";
        this.plugin.viewState.enabledKinds = {
          ...this.plugin.settings.enabledFileKinds,
        };
        void this.plugin.savePersistedData();
        this.renderFromCache();
      },
      onCreateNewNote: () => {
        this.openNewNoteModal(this.plugin.viewState.focusedFolderPath);
      },
      onRefresh: () => {
        this.pinyinMatcher.clearCache();
        this.rebuildAndRender();
      },
    });

    this.bodyEl = mainPaneEl.createDiv({ cls: "vl-body" });
    this.footerEl = mainPaneEl.createDiv({ cls: "vl-footer" });

    // 响应容器宽度变化，仅当瀑布流列数实际发生变化时才重排，避免无谓重绘
    const onResize = debounce(
      () => {
        if (!this.bodyEl) return;
        const w = this.bodyEl.clientWidth - 40;
        if (w <= 0) return;
        const nextCols = computeMasonryColumnCount(
          w,
          this.plugin.viewState.cardDensity,
          10
        );
        this.lastMeasuredWidth = w;
        if (nextCols !== this.lastColumnCount) {
          this.lastColumnCount = nextCols;
          this.renderFromCache();
        }
      },
      120,
      true
    );

    this.resizeObserver = new ResizeObserver(() => onResize());
    this.resizeObserver.observe(this.bodyEl);

    // 仅在视图打开期间监听库变化与文件树聚焦桥接事件
    this.registerEvent(this.app.vault.on("create", () => this.scheduleRebuild()));
    this.registerEvent(this.app.vault.on("delete", () => this.scheduleRebuild()));
    this.registerEvent(this.app.vault.on("rename", () => this.scheduleRebuild()));
    this.registerEvent(
      this.app.metadataCache.on("changed", () => this.scheduleRebuild())
    );
    this.registerEvent(
      this.app.metadataCache.on("resolved", () => this.scheduleRebuild())
    );

    // 订阅来自左侧 Folder Focus 的聚焦切换
    this.unsubscribeBridge = this.plugin.focusBridge.subscribe((evt) => {
      if (evt.source === "content-map") return;
      if (!this.isSyncedWithExplorer()) return;
      this.focusFolder(evt.path, false);
    });

    // 鼠标后退侧键：仅在指针位于 Vault-Lens 区域内时直接返回上一级父目录
    this.unbindMouseBack = bindMouseBackGoUp(this.containerEl, {
      isEnabled: () => this.plugin.settings.enableMouseSideButtonUp,
      onGoUp: () => this.goUp(),
    });

    // 若联动已开启且内置 Folder Focus 正在运行，打开地图时直接对齐当前文件树聚焦目录
    if (this.isSyncedWithExplorer()) {
      this.plugin.viewState.focusedFolderPath =
        this.plugin.folderFocus.getCurrentFocusPath();
    }

    this.rebuildAndRender();
  }

  public async onClose(): Promise<void> {
    this.unsubscribeBridge?.();
    this.unsubscribeBridge = null;
    this.unbindMouseBack?.();
    this.unbindMouseBack = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.toolbar?.destroy();
    this.toolbar = null;
    this.drawerRenderer = null;
    this.pinyinMatcher.clearCache();
    this.rootTree = null;
    this.bodyEl = null;
    this.footerEl = null;
  }

  private isSyncedWithExplorer(): boolean {
    return (
      this.plugin.settings.folderFocus.syncWithContentMap &&
      this.plugin.folderFocus.isRunning()
    );
  }

  public focusFolder(rawPath: string, notifyBridge = true): void {
    const normalized = normalizeFolderPath(rawPath);
    this.plugin.viewState.focusedFolderPath = normalized;
    this.plugin.viewState.selectedTag = "";
    this.plugin.viewState.selectedPropertyKey = "";
    this.plugin.viewState.selectedPropertyValue = "";
    void this.plugin.savePersistedData();

    if (notifyBridge && this.isSyncedWithExplorer()) {
      this.plugin.focusBridge.emit(normalized, "content-map");
    }

    this.renderFromCache();
    if (this.bodyEl) {
      this.bodyEl.scrollTop = 0;
    }
  }

  public goUp(): void {
    if (this.isSyncedWithExplorer()) {
      this.plugin.folderFocus.goUp();
      return;
    }
    const current = this.plugin.viewState.focusedFolderPath;
    if (!current) return;
    this.focusFolder(getParentFolderPath(current), false);
  }

  public handleSyncModeChanged(): void {
    if (this.isSyncedWithExplorer()) {
      this.plugin.viewState.focusedFolderPath =
        this.plugin.folderFocus.getCurrentFocusPath();
      this.plugin.viewState.selectedTag = "";
      this.plugin.viewState.selectedPropertyKey = "";
      this.plugin.viewState.selectedPropertyValue = "";
      void this.plugin.savePersistedData();
    }
    this.renderFromCache();
    // 切换联动/独立模式会显示或隐藏快选抽屉，下一帧重新校准瀑布流列数
    window.requestAnimationFrame(() => {
      if (!this.bodyEl) return;
      this.lastMeasuredWidth = Math.max(0, this.bodyEl.clientWidth - 40);
      this.renderFromCache();
    });
  }

  public focusSearchInput(): void {
    this.toolbar?.focusSearch();
  }

  public rebuildAndRender(): void {
    this.rootTree = this.indexer.buildTree(this.plugin.settings);
    this.renderFromCache();
  }

  private openNewNoteModal(folderPath: string): void {
    new NewNoteModal(this.app, folderPath, () => {
      this.scheduleRebuild();
    }).open();
  }

  private toggleDrawer(force?: boolean): void {
    this.plugin.viewState.drawerOpen =
      force !== undefined ? force : !this.plugin.viewState.drawerOpen;
    void this.plugin.savePersistedData();
    this.renderFromCache();
    // 抽屉开合改变画布宽度后，下一帧校准瀑布流列数
    window.requestAnimationFrame(() => {
      if (!this.bodyEl) return;
      this.lastMeasuredWidth = Math.max(0, this.bodyEl.clientWidth - 40);
      this.renderFromCache();
    });
  }

  private toggleDrawerFolderExpand(folderPath: string): void {
    const list = this.plugin.viewState.expandedDrawerFolders;
    const idx = list.indexOf(folderPath);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.push(folderPath);
    }
    void this.plugin.savePersistedData();
    this.renderFromCache();
  }

  private togglePinFolder(folderPath: string): void {
    const normalized = normalizeFolderPath(folderPath);
    if (!normalized) return;
    const pinned = this.plugin.viewState.pinnedFolders;
    const idx = pinned.indexOf(normalized);
    if (idx >= 0) {
      pinned.splice(idx, 1);
    } else {
      pinned.push(normalized);
    }
    void this.plugin.savePersistedData();
    this.renderFromCache();
  }

  private toggleFolderCardExpand(folderPath: string): void {
    const list = this.plugin.viewState.expandedFolderCards;
    const idx = list.indexOf(folderPath);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.push(folderPath);
    }
    void this.plugin.savePersistedData();
    this.renderFromCache();
  }

  private toggleFileOutline(filePath: string): void {
    const list = this.plugin.viewState.expandedFileOutlines;
    const idx = list.indexOf(filePath);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.push(filePath);
    }
    void this.plugin.savePersistedData();
    this.renderFromCache();
  }

  private togglePinnedStrip(): void {
    this.plugin.viewState.pinnedStripCollapsed =
      !this.plugin.viewState.pinnedStripCollapsed;
    void this.plugin.savePersistedData();
    this.renderFromCache();
  }

  private renderFromCache(): void {
    if (
      !this.rootTree ||
      !this.bodyEl ||
      !this.footerEl ||
      !this.toolbar ||
      !this.drawerRenderer
    ) {
      return;
    }

    const state = this.plugin.viewState;
    const settings = this.plugin.settings;

    let focusedRaw = this.indexer.findFolderNode(
      this.rootTree,
      state.focusedFolderPath
    );
    if (!focusedRaw) {
      focusedRaw = this.rootTree;
      if (state.focusedFolderPath !== "") {
        state.focusedFolderPath = "";
        void this.plugin.savePersistedData();
      }
    }

    const syncedWithExplorer = this.isSyncedWithExplorer();

    // 联动模式下左侧文件树已承担目录树角色，隐藏重复的专题快选抽屉
    this.drawerRenderer.render(this.rootTree, state, syncedWithExplorer);

    const availableTags = this.filterEngine.collectTags(
      focusedRaw,
      state.enabledKinds
    );
    const availableProperties = this.filterEngine.collectProperties(
      focusedRaw,
      state.enabledKinds
    );

    const filteredFocused = this.filterEngine.filterFolder(focusedRaw, {
      query: this.searchQuery,
      enabledKinds: state.enabledKinds,
      selectedTag: state.selectedTag,
      selectedPropertyKey: state.selectedPropertyKey,
      selectedPropertyValue: state.selectedPropertyValue,
      showEmptyFolders: settings.showEmptyFolders,
    });

    const effectiveMode: "folder-cards" | "note-outline" =
      state.viewMode === "auto"
        ? filteredFocused.subfolders.length > 0
          ? "folder-cards"
          : "note-outline"
        : state.viewMode;

    const breadcrumbs = this.indexer.getBreadcrumbs(
      this.rootTree,
      focusedRaw.path
    );

    this.toolbar.update({
      breadcrumbs,
      state,
      effectiveMode,
      syncedWithExplorer,
      availableTags,
      availableProperties,
    });

    const hasActiveSearch =
      this.searchQuery.trim().length > 0 ||
      state.selectedTag.trim().length > 0 ||
      state.selectedPropertyKey.trim().length > 0;

    const measuredWidth =
      this.bodyEl.clientWidth > 120
        ? this.bodyEl.clientWidth - 48
        : this.lastMeasuredWidth || 960;
    this.lastMeasuredWidth = measuredWidth;
    this.lastColumnCount = computeMasonryColumnCount(
      measuredWidth,
      state.cardDensity,
      10
    );

    const prevScrollTop = this.bodyEl.scrollTop;
    this.bodyEl.empty();

    if (effectiveMode === "folder-cards") {
      renderFolderCardsView(this.bodyEl, filteredFocused, {
        app: this.app,
        hoverParent: this,
        settings,
        state,
        hasActiveSearch,
        containerWidth: measuredWidth,
        onDrillDown: (path) => this.focusFolder(path),
        onTogglePinFolder: (path) => this.togglePinFolder(path),
        onCreateNewNote: (path) => this.openNewNoteModal(path),
        onToggleFolderCardExpand: (path) => this.toggleFolderCardExpand(path),
        onToggleFileOutline: (path) => this.toggleFileOutline(path),
        onTogglePinnedStrip: () => this.togglePinnedStrip(),
      });
    } else {
      renderNoteOutlineView(this.bodyEl, filteredFocused, {
        app: this.app,
        hoverParent: this,
        settings,
        state,
        hasActiveSearch,
        containerWidth: measuredWidth,
        onDrillDown: (path) => this.focusFolder(path),
        onSelectTag: (tag) => {
          state.selectedTag = tag;
          void this.plugin.savePersistedData();
          this.renderFromCache();
        },
        onSelectProperty: (key, val) => {
          state.selectedPropertyKey = key;
          state.selectedPropertyValue = val;
          void this.plugin.savePersistedData();
          this.renderFromCache();
        },
        onToggleFileOutline: (path) => this.toggleFileOutline(path),
        onCreateNewNote: (path) => this.openNewNoteModal(path),
      });
    }

    this.bodyEl.scrollTop = prevScrollTop;

    // 极简底部状态信息
    this.footerEl.empty();
    const modeLabel =
      effectiveMode === "folder-cards" ? "目录瀑布流" : "笔记大纲";
    const filterNote = hasActiveSearch ? " · 已筛选" : "";
    this.footerEl.createSpan({
      text: `${modeLabel} · ${filteredFocused.totalSubfolderCount} 个子目录 · ${filteredFocused.totalFileCount} 份文件${filterNote}`,
    });
    this.footerEl.createSpan({
      cls: "vl-footer-hint",
      text: "单击打开 · Ctrl+单击新标签页 · 右键菜单",
    });
  }
}
