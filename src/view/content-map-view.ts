import {
  HoverPopover,
  ItemView,
  TFile,
  TFolder,
  WorkspaceLeaf,
  debounce,
} from "obsidian";
import type VaultLensPlugin from "../main";
import type {
  CardDensity,
  FilteredFolderNode,
  FilterMatchMode,
  FolderNode,
  OutlineDepth,
  SupportedFileKind,
  ViewMode,
} from "../types";
import { FilterEngine } from "../core/filter-engine";
import { openFolderInMindMapLens } from "../core/mindmap-bridge";
import type { MindMapHeadingDepth } from "../core/mindmap-exporter";
import { bindMouseBackGoUp } from "../core/mouse-nav";
import { PinyinMatcher } from "../core/pinyin-matcher";
import { getParentFolderPath, normalizeFolderPath } from "../core/sort-utils";
import { VaultIndexer } from "../core/vault-indexer";
import { TopicDrawerRenderer } from "./drawer-renderer";
import { ConfirmDeleteModal } from "./confirm-delete-modal";
import { renderFolderCardsView } from "./folder-card-renderer";
import { computeMasonryColumnCount } from "./masonry-layout";
import { MindMapStageController } from "./mindmap-stage-renderer";
import { NewFolderModal } from "./new-folder-modal";
import { NewNoteModal } from "./new-note-modal";
import { renderNoteOutlineView } from "./note-card-renderer";
import { ToolbarController } from "./toolbar-renderer";
import { showCanvasContextMenu, VIEW_TYPE_VAULT_LENS } from "./ui-helpers";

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
  private pendingTransition: "drill-in" | "drill-out" | null = null;
  private rebalanceTimer: number | null = null;

  private rootTree: FolderNode | null = null;
  private lastFilteredFocused: FilteredFolderNode | null = null;
  private lastEffectiveMode: "folder-cards" | "note-outline" | "mindmap" =
    "folder-cards";
  private lastHasActiveSearch = false;
  private mindmapStage: MindMapStageController | null = null;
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
      onMindMapDepthChange: (depth: OutlineDepth) => {
        this.plugin.viewState.mindmapHeadingDepth = depth;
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
      onFilterMatchModeChange: (mode: FilterMatchMode) => {
        this.plugin.viewState.filterMatchMode = mode;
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
      onCreateNewFolder: () => {
        this.openNewFolderModal(this.plugin.viewState.focusedFolderPath);
      },
      onToggleCollapseAll: () => {
        this.toggleCollapseAllVisibleCards();
      },
      onRefresh: () => {
        this.pinyinMatcher.clearCache();
        this.rebuildAndRender();
      },
    });

    this.bodyEl = mainPaneEl.createDiv({ cls: "vl-body" });
    this.bodyEl.addEventListener("contextmenu", (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          ".vl-card, .vl-direct-banner, .vl-note-section-header, .vl-empty-state, .mms-node, .mms-inspector, .mms-zoom-controls, .vl-mm-float-controls, .vl-mm-focus-chip"
        )
      ) {
        return;
      }
      const { hasCards, allCollapsed } = this.getVisibleCollapseState();
      showCanvasContextMenu(e, {
        hasCards,
        allCollapsed,
        onCreateNewNote: () =>
          this.openNewNoteModal(this.plugin.viewState.focusedFolderPath),
        onCreateNewFolder: () =>
          this.openNewFolderModal(this.plugin.viewState.focusedFolderPath),
        onToggleCollapseAll: () => this.toggleCollapseAllVisibleCards(),
        onOpenInMindMap: () => {
          void this.openInMindMap();
        },
      });
    });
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

    // 视图内快捷键：/ 聚焦搜索、Esc 逐层退出弹窗/搜索、Alt+↑ 返回上一级目录
    this.registerDomEvent(window, "keydown", (e: KeyboardEvent) =>
      this.handleKeyDown(e)
    );

    // 若联动已开启且内置 Folder Focus 正在运行，打开地图时直接对齐当前文件树聚焦目录
    if (this.isSyncedWithExplorer()) {
      this.plugin.viewState.focusedFolderPath =
        this.plugin.folderFocus.getCurrentFocusPath();
    }

    this.rebuildAndRender();
  }

  public async onClose(): Promise<void> {
    if (this.rebalanceTimer !== null) {
      window.clearTimeout(this.rebalanceTimer);
      this.rebalanceTimer = null;
    }
    this.unsubscribeBridge?.();
    this.unsubscribeBridge = null;
    this.unbindMouseBack?.();
    this.unbindMouseBack = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.toolbar?.destroy();
    this.toolbar = null;
    this.mindmapStage?.destroy();
    this.mindmapStage = null;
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
    const prevPath = normalizeFolderPath(
      this.plugin.viewState.focusedFolderPath
    );

    if (normalized !== prevPath) {
      const isGoingUp =
        !normalized ||
        (prevPath.length > 0 && prevPath.startsWith(`${normalized}/`));
      this.pendingTransition = isGoingUp ? "drill-out" : "drill-in";
    } else {
      this.pendingTransition = null;
    }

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

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.isComposing || e.keyCode === 229) return;
    if (this.app.workspace.getActiveViewOfType(ContentMapView) !== this) return;

    const target = e.target as HTMLElement | null;
    if (target?.closest(".modal-container")) return;

    const isEditable =
      target !== null &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable);

    if (
      e.key === "/" &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      !e.shiftKey &&
      !isEditable
    ) {
      e.preventDefault();
      this.focusSearchInput();
      return;
    }

    if (
      e.key === "Escape" &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      !e.shiftKey
    ) {
      if (this.toolbar?.isPopoverOpen()) {
        e.preventDefault();
        this.toolbar.closePopover();
        return;
      }
      if (this.searchQuery.length > 0) {
        e.preventDefault();
        this.toolbar?.clearSearch(this.toolbar.isSearchFocused());
        return;
      }
      if (this.toolbar?.isSearchFocused()) {
        e.preventDefault();
        this.toolbar.blurSearch();
        return;
      }
      return;
    }

    if (
      e.key === "ArrowUp" &&
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      !isEditable
    ) {
      e.preventDefault();
      this.goUp();
    }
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

  private openNewFolderModal(folderPath: string): void {
    new NewFolderModal(this.app, folderPath, (res) => {
      this.rebuildAndRender();
      if (res.enterAfterCreate) {
        this.focusFolder(res.folderPath);
      }
    }).open();
  }

  private confirmDeleteFile(file: TFile): void {
    new ConfirmDeleteModal(this.app, { kind: "file", file }, (deletedPath) => {
      const state = this.plugin.viewState;
      state.collapsedCardPaths = state.collapsedCardPaths.filter(
        (p) => p !== deletedPath
      );
      state.expandedFileOutlines = state.expandedFileOutlines.filter(
        (p) => p !== deletedPath
      );
      void this.plugin.savePersistedData();
      this.rebuildAndRender();
    }).open();
  }

  private confirmDeleteFolder(folder: TFolder): void {
    new ConfirmDeleteModal(
      this.app,
      { kind: "folder", folder },
      (deletedPath) => {
        const isRemoved = (p: string) =>
          p === deletedPath || p.startsWith(`${deletedPath}/`);
        const state = this.plugin.viewState;
        state.pinnedFolders = state.pinnedFolders.filter((p) => !isRemoved(p));
        state.collapsedCardPaths = state.collapsedCardPaths.filter(
          (p) => !isRemoved(p)
        );
        state.expandedFolderCards = state.expandedFolderCards.filter(
          (p) => !isRemoved(p)
        );
        state.expandedDrawerFolders = state.expandedDrawerFolders.filter(
          (p) => !isRemoved(p)
        );
        state.expandedFileOutlines = state.expandedFileOutlines.filter(
          (p) => !isRemoved(p)
        );
        void this.plugin.savePersistedData();
        this.rebuildAndRender();
      }
    ).open();
  }

  private getVisibleCardElements(): HTMLElement[] {
    if (!this.bodyEl) return [];
    return Array.from(
      this.bodyEl.querySelectorAll<HTMLElement>("[data-vl-card-path]")
    );
  }

  private getVisibleCollapseState(): { hasCards: boolean; allCollapsed: boolean } {
    if (this.lastEffectiveMode === "mindmap") {
      return {
        hasCards: Boolean(this.mindmapStage?.hasActiveHandle()),
        allCollapsed: Boolean(this.mindmapStage?.isCollapsed()),
      };
    }
    const cards = this.getVisibleCardElements();
    if (cards.length === 0) {
      return { hasCards: false, allCollapsed: false };
    }
    return {
      hasCards: true,
      allCollapsed: cards.every((el) => el.hasClass("is-collapsed")),
    };
  }

  private syncCollapseAllButton(): void {
    const { hasCards, allCollapsed } = this.getVisibleCollapseState();
    this.toolbar?.updateCollapseAllState(hasCards, allCollapsed);
  }

  /**
   * 单卡折叠/展开：直接原地切换 DOM 状态播完 Grid 0fr/1fr 动画，不立即重绘整页以免打断动效。
   */
  private toggleCardCollapse(
    cardPath: string,
    cardEl: HTMLElement,
    btnEl: HTMLElement
  ): void {
    const list = this.plugin.viewState.collapsedCardPaths;
    const idx = list.indexOf(cardPath);
    const nextCollapsed = idx < 0;
    if (nextCollapsed) {
      list.push(cardPath);
    } else {
      list.splice(idx, 1);
    }
    void this.plugin.savePersistedData();

    cardEl.toggleClass("is-collapsed", nextCollapsed);
    const label = nextCollapsed ? "展开此卡片" : "折叠此卡片";
    btnEl.setAttr("title", label);
    btnEl.setAttr("aria-label", label);

    this.syncCollapseAllButton();
  }

  /**
   * 一键全部折叠/展开：先同步切换全部可见卡片播完动画，待 235ms 动画结束后再静默重排瀑布流列平衡。
   */
  private toggleCollapseAllVisibleCards(): void {
    if (this.lastEffectiveMode === "mindmap") {
      this.mindmapStage?.toggleCollapseAll();
      return;
    }
    const cards = this.getVisibleCardElements();
    if (cards.length === 0) return;

    const allCollapsed = cards.every((el) => el.hasClass("is-collapsed"));
    const nextCollapsed = !allCollapsed;
    const collapsedSet = new Set(this.plugin.viewState.collapsedCardPaths);

    for (const cardEl of cards) {
      const path = cardEl.dataset.vlCardPath;
      if (!path) continue;
      if (nextCollapsed) {
        collapsedSet.add(path);
      } else {
        collapsedSet.delete(path);
      }
      cardEl.toggleClass("is-collapsed", nextCollapsed);
      const btn = cardEl.querySelector<HTMLElement>(".vl-card-collapse-btn");
      if (btn) {
        const label = nextCollapsed ? "展开此卡片" : "折叠此卡片";
        btn.setAttr("title", label);
        btn.setAttr("aria-label", label);
      }
    }

    this.plugin.viewState.collapsedCardPaths = Array.from(collapsedSet);
    void this.plugin.savePersistedData();
    this.syncCollapseAllButton();

    if (this.rebalanceTimer !== null) {
      window.clearTimeout(this.rebalanceTimer);
    }
    this.rebalanceTimer = window.setTimeout(() => {
      this.rebalanceTimer = null;
      this.pendingTransition = null;
      this.renderFromCache();
    }, 235);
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

  public async openInMindMap(options?: {
    folder?: FilteredFolderNode;
    headingDepth?: MindMapHeadingDepth;
    newTab?: boolean;
  }): Promise<void> {
    const targetFolder = options?.folder ?? this.lastFilteredFocused;
    if (!targetFolder) return;

    const rootTitle = targetFolder.path
      ? targetFolder.name
      : this.app.vault.getName();

    const defaultDepth: MindMapHeadingDepth =
      this.lastEffectiveMode === "mindmap"
        ? this.plugin.viewState.mindmapHeadingDepth
        : this.lastEffectiveMode === "note-outline"
          ? this.plugin.viewState.outlineDepth
          : 0;
    const headingDepth = options?.headingDepth ?? defaultDepth;

    await openFolderInMindMapLens(this.app, targetFolder, {
      rootTitle,
      headingDepth,
      onlyMatched: this.lastHasActiveSearch,
      newTab: options?.newTab,
    });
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
      matchMode: state.filterMatchMode,
    });

    const effectiveMode: "folder-cards" | "note-outline" | "mindmap" =
      state.viewMode === "auto"
        ? filteredFocused.subfolders.length > 0
          ? "folder-cards"
          : "note-outline"
        : state.viewMode;

    const breadcrumbs = this.indexer.getBreadcrumbs(
      this.rootTree,
      focusedRaw.path
    );

    const hasSearchQuery = this.searchQuery.trim().length > 0;
    const hasActiveSearch =
      hasSearchQuery ||
      state.selectedTag.trim().length > 0 ||
      state.selectedPropertyKey.trim().length > 0;

    this.lastFilteredFocused = filteredFocused;
    this.lastEffectiveMode = effectiveMode;
    this.lastHasActiveSearch = hasActiveSearch;

    this.toolbar.update({
      breadcrumbs,
      state,
      effectiveMode,
      syncedWithExplorer,
      availableTags,
      availableProperties,
      hasSearchQuery,
      matchedFileCount: filteredFocused.matchedFileCount,
      totalFileCount: filteredFocused.totalFileCount,
    });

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

    if (this.rebalanceTimer !== null) {
      window.clearTimeout(this.rebalanceTimer);
      this.rebalanceTimer = null;
    }

    const transition = this.pendingTransition;
    this.pendingTransition = null;

    this.bodyEl.toggleClass("vl-body-mindmap", effectiveMode === "mindmap");

    if (effectiveMode === "mindmap") {
      if (!this.mindmapStage) {
        this.mindmapStage = new MindMapStageController(this.app, {
          onDrillDown: (path) => this.focusFolder(path),
          onGoUp: () => this.goUp(),
          onTogglePinFolder: (path) => this.togglePinFolder(path),
          onCreateNewNote: (path) => this.openNewNoteModal(path),
          onCreateNewFolder: (path) => this.openNewFolderModal(path),
          onDeleteFile: (file) => this.confirmDeleteFile(file),
          onDeleteFolder: (folder) => this.confirmDeleteFolder(folder),
          onPopOutMindMap: (folderNode) => {
            void this.openInMindMap({
              folder: folderNode,
              headingDepth: state.mindmapHeadingDepth,
            });
          },
          onCollapseStateChange: () => this.syncCollapseAllButton(),
        });
      }

      const rootTitle = filteredFocused.path
        ? filteredFocused.name
        : this.app.vault.getName();

      this.mindmapStage.render(this.bodyEl, {
        folder: filteredFocused,
        state,
        rootTitle,
        headingDepth: state.mindmapHeadingDepth,
        onlyMatched: hasActiveSearch,
      });

      this.syncCollapseAllButton();

      this.footerEl.empty();
      const filterNote = hasActiveSearch ? " · 已筛选" : "";
      this.footerEl.createSpan({
        text: `思维导图 · ${filteredFocused.totalSubfolderCount} 个子目录 · ${filteredFocused.totalFileCount} 份文件${filterNote}`,
      });
      this.footerEl.createSpan({
        cls: "vl-footer-hint",
        text: "拖拽平移 · 滚轮缩放 · 双击展开/打开 · 右键目录钻入 · 侧键/Alt+↑ 返回上级",
      });
      return;
    }

    if (this.mindmapStage) {
      this.mindmapStage.destroy();
      this.mindmapStage = null;
    }

    const prevScrollTop = this.bodyEl.scrollTop;
    this.bodyEl.empty();

    const stageEl = this.bodyEl.createDiv({
      cls: `vl-stage ${
        transition === "drill-in"
          ? "vl-anim-drill-in"
          : transition === "drill-out"
            ? "vl-anim-drill-out"
            : ""
      }`,
    });

    if (effectiveMode === "folder-cards") {
      renderFolderCardsView(stageEl, filteredFocused, {
        app: this.app,
        hoverParent: this,
        settings,
        state,
        hasActiveSearch,
        containerWidth: measuredWidth,
        onDrillDown: (path) => this.focusFolder(path),
        onTogglePinFolder: (path) => this.togglePinFolder(path),
        onCreateNewNote: (path) => this.openNewNoteModal(path),
        onCreateNewFolder: (path) => this.openNewFolderModal(path),
        onDeleteFile: (file) => this.confirmDeleteFile(file),
        onDeleteFolder: (folder) => this.confirmDeleteFolder(folder),
        onOpenFolderInMindMap: (folderNode) => {
          void this.openInMindMap({ folder: folderNode });
        },
        onToggleFolderCardExpand: (path) => this.toggleFolderCardExpand(path),
        onToggleCardCollapse: (path, cardEl, btnEl) =>
          this.toggleCardCollapse(path, cardEl, btnEl),
        onToggleFileOutline: (path) => this.toggleFileOutline(path),
        onTogglePinnedStrip: () => this.togglePinnedStrip(),
      });
    } else {
      renderNoteOutlineView(stageEl, filteredFocused, {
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
        onToggleCardCollapse: (path, cardEl, btnEl) =>
          this.toggleCardCollapse(path, cardEl, btnEl),
        onCreateNewNote: (path) => this.openNewNoteModal(path),
        onDeleteFile: (file) => this.confirmDeleteFile(file),
      });
    }

    this.bodyEl.scrollTop = prevScrollTop;
    this.syncCollapseAllButton();

    // 极简底部状态信息
    this.footerEl.empty();
    const modeLabel =
      effectiveMode === "folder-cards" ? "目录瀑布流" : "笔记大纲";
    const filterNote = hasActiveSearch
      ? state.filterMatchMode === "highlight"
        ? ` · 高亮命中 ${filteredFocused.matchedFileCount}/${filteredFocused.totalFileCount}`
        : " · 已筛选"
      : "";
    this.footerEl.createSpan({
      text: `${modeLabel} · ${filteredFocused.totalSubfolderCount} 个子目录 · ${filteredFocused.totalFileCount} 份文件${filterNote}`,
    });
    this.footerEl.createSpan({
      cls: "vl-footer-hint",
      text: "单击打开 · Ctrl+单击新标签页 · / 搜索 · Alt+↑ 上级 · 右键菜单",
    });
  }
}
