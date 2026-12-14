import {
  App,
  EventRef,
  Menu,
  Notice,
  TAbstractFile,
  TFile,
  TFolder,
  WorkspaceLeaf,
  setIcon,
} from "obsidian";
import type { FocusBridge } from "../core/focus-bridge";
import { bindMouseBackGoUp } from "../core/mouse-nav";
import { ExplorerBreadcrumbBar } from "./breadcrumb-bar";
import {
  ExplorerFileItemLike,
  FileExplorerViewLike,
  ensureFolderItemExpanded,
  shouldProtectExpandedFolder,
  syncExplorerVirtualScroll,
} from "./explorer-sync";
import {
  NavigationHistory,
  findDeepestVisibleCollapsedAncestor,
  getAncestorPaths,
  getItemVisibility,
  getParentPath,
  normalizeVaultPath,
} from "./path-utils";
import type { FolderFocusSettings } from "./types";

const FOCUS_BUTTON_CLASS = "vl-ffe-focus-toolbar-btn";
const ROOT_ACTIVE_CLASS = "vl-ffe-focus-active";
const HIDE_HEADER_CLASS = "vl-ffe-hide-focused-header";
const ACTIVE_ANCESTOR_CLASS = "vl-ffe-active-ancestor-highlight";
const FOCUS_EXPAND_GUARD_MS = 400;
const FOCUS_RECHECK_DELAY_MS = 280;
const ITEM_CLASSES = [
  "vl-ffe-item-hidden",
  "vl-ffe-item-ancestor",
  "vl-ffe-item-focused",
  "vl-ffe-item-descendant",
];

export interface FolderFocusHostCallbacks {
  getSettings: () => FolderFocusSettings;
  isMouseSideButtonEnabled: () => boolean;
  onOpenContentMap: (folderPath: string) => void;
  onRequestCreateFolder?: (folderPath: string) => void;
}

/**
 * 独立可启停的文件树聚焦子模块：
 * 接管原生 File Explorer 的双击钻取、面包屑历史与折叠祖先高亮，
 * 并通过 FocusBridge 与 Vault-Lens 内容地图视图双向通信。
 */
export class FolderFocusController {
  private app: App;
  private bridge: FocusBridge;
  private host: FolderFocusHostCallbacks;

  private active = false;
  private currentFocusPath = "";
  private history = new NavigationHistory(100);

  private boundContainers = new WeakSet<HTMLElement>();
  private domCleanups: Array<() => void> = [];
  private eventRefs: EventRef[] = [];
  private unsubscribeBridge: (() => void) | null = null;
  private breadcrumbs = new WeakMap<HTMLElement, ExplorerBreadcrumbBar>();
  private collapseObservers: MutationObserver[] = [];

  private refreshTimer: number | null = null;
  private ancestorHighlightTimer: number | null = null;
  private focusExpandGuardUntil = 0;
  private focusGuardRafId: number | null = null;
  private focusGuardTimer: number | null = null;
  private focusGuardGeneration = 0;
  private isRepairingFocusChain = false;

  constructor(
    app: App,
    bridge: FocusBridge,
    host: FolderFocusHostCallbacks
  ) {
    this.app = app;
    this.bridge = bridge;
    this.host = host;
  }

  public isRunning(): boolean {
    return this.active;
  }

  public getCurrentFocusPath(): string {
    return this.currentFocusPath;
  }

  public get canBack(): boolean {
    return this.history.canBack;
  }

  public get canForward(): boolean {
    return this.history.canForward;
  }

  private get settings(): FolderFocusSettings {
    return this.host.getSettings();
  }

  /**
   * 检测旧版独立插件 folder-focus-explorer 是否仍在启用，避免双面包屑与双监听器冲突。
   */
  public hasLegacyPluginConflict(): boolean {
    const internal = this.app as unknown as {
      plugins?: { enabledPlugins?: Set<string> };
    };
    return Boolean(
      internal.plugins?.enabledPlugins?.has("folder-focus-explorer")
    );
  }

  public start(): void {
    if (this.active) return;
    if (!this.settings.enabled) return;

    if (this.hasLegacyPluginConflict()) {
      new Notice(
        "Vault-Lens：检测到旧版 Folder Focus Explorer 仍处于启用状态，请先关闭它以启用内置文件树聚焦联动。",
        6000
      );
      return;
    }

    this.active = true;

    this.app.workspace.onLayoutReady(() => {
      if (!this.active) return;
      this.attachToExplorers();
      this.refreshAllExplorers();
    });

    this.eventRefs.push(
      this.app.workspace.on("layout-change", () => {
        if (!this.active) return;
        this.attachToExplorers();
        this.scheduleRefresh(50);
      })
    );

    this.eventRefs.push(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!this.active) return;
        this.populateContextMenu(menu, file);
      })
    );

    this.eventRefs.push(
      this.app.workspace.on("file-open", (file) => {
        if (!this.active) return;
        this.scheduleAncestorHighlight(30);
        if (!file || !this.currentFocusPath || !this.settings.autofocusOnFileOpen) {
          return;
        }
        const visibility = getItemVisibility(this.currentFocusPath, file.path);
        if (visibility === "hidden") {
          this.navigateTo(getParentPath(file.path));
        }
      })
    );

    this.eventRefs.push(
      this.app.workspace.on("active-leaf-change", () => {
        if (!this.active) return;
        this.scheduleAncestorHighlight(30);
      })
    );

    this.eventRefs.push(
      this.app.vault.on("create", () => {
        if (this.active && this.currentFocusPath) {
          this.scheduleRefresh(80);
        }
      })
    );

    this.eventRefs.push(
      this.app.vault.on("rename", (file, oldPath) => {
        if (!this.active) return;
        const normalizedOld = normalizeVaultPath(oldPath);
        const normalizedNew = normalizeVaultPath(file.path);
        this.history.syncRename(normalizedOld, normalizedNew);
        if (this.currentFocusPath) {
          let changed = false;
          if (this.currentFocusPath === normalizedOld) {
            this.currentFocusPath = normalizedNew;
            changed = true;
          } else if (this.currentFocusPath.startsWith(`${normalizedOld}/`)) {
            this.currentFocusPath = `${normalizedNew}${this.currentFocusPath.slice(
              normalizedOld.length
            )}`;
            changed = true;
          }
          if (changed) {
            this.bridge.emit(this.currentFocusPath, "explorer");
          }
          this.scheduleRefresh(80);
        }
      })
    );

    this.eventRefs.push(
      this.app.vault.on("delete", (file) => {
        if (!this.active) return;
        const deletedPath = normalizeVaultPath(file.path);
        const nextPath = this.history.syncDelete(deletedPath);
        if (
          this.currentFocusPath &&
          (this.currentFocusPath === deletedPath ||
            this.currentFocusPath.startsWith(`${deletedPath}/`))
        ) {
          this.currentFocusPath = this.findNearestExistingFolder(nextPath);
          this.bridge.emit(this.currentFocusPath, "explorer");
          this.scheduleRefresh(60);
        } else if (this.currentFocusPath) {
          this.scheduleRefresh(80);
        }
      })
    );

    // 接收来自 Vault-Lens 内容地图的反向钻入同步
    this.unsubscribeBridge = this.bridge.subscribe((evt) => {
      if (!this.active || evt.source === "explorer") return;
      if (!this.settings.syncWithContentMap) return;
      this.navigateTo(evt.path, true, false);
    });
  }

  public stop(): void {
    if (!this.active) return;
    this.active = false;

    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.ancestorHighlightTimer !== null) {
      window.clearTimeout(this.ancestorHighlightTimer);
      this.ancestorHighlightTimer = null;
    }
    this.cancelFocusExpandGuard();

    for (const ref of this.eventRefs) {
      this.app.workspace.offref(ref);
      this.app.vault.offref(ref);
    }
    this.eventRefs = [];

    this.unsubscribeBridge?.();
    this.unsubscribeBridge = null;

    for (const cleanup of this.domCleanups) {
      cleanup();
    }
    this.domCleanups = [];
    this.boundContainers = new WeakSet<HTMLElement>();

    for (const observer of this.collapseObservers) {
      observer.disconnect();
    }
    this.collapseObservers = [];

    for (const explorer of this.getFileExplorers()) {
      const view = explorer.view as unknown as FileExplorerViewLike;
      const container = view.containerEl;
      this.clearExplorerStyles(view);
      this.clearAncestorHighlights(view);
      this.breadcrumbs.get(container)?.destroy();
      container.querySelector(`.${FOCUS_BUTTON_CLASS}`)?.remove();
      syncExplorerVirtualScroll(view, true);
    }
    this.breadcrumbs = new WeakMap<HTMLElement, ExplorerBreadcrumbBar>();
    this.currentFocusPath = "";
    this.history.reset();
  }

  public applySettingsChange(): void {
    if (this.settings.enabled && !this.active) {
      this.start();
      return;
    }
    if (!this.settings.enabled && this.active) {
      this.stop();
      return;
    }
    if (this.active) {
      this.syncToolbarButtons();
      this.refreshAllExplorers();
    }
  }

  private getFileExplorers(): WorkspaceLeaf[] {
    return this.app.workspace.getLeavesOfType("file-explorer");
  }

  private scheduleRefresh(delayMs: number): void {
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      if (this.active) this.refreshAllExplorers();
    }, delayMs);
  }

  private scheduleAncestorHighlight(delayMs: number): void {
    if (this.ancestorHighlightTimer !== null) {
      window.clearTimeout(this.ancestorHighlightTimer);
    }
    this.ancestorHighlightTimer = window.setTimeout(() => {
      this.ancestorHighlightTimer = null;
      if (this.active) this.updateActiveAncestorHighlight();
    }, delayMs);
  }

  private attachToExplorers(): void {
    for (const explorer of this.getFileExplorers()) {
      const view = explorer.view as unknown as FileExplorerViewLike;
      const container = view.containerEl;

      if (!this.breadcrumbs.has(container)) {
        const bar = new ExplorerBreadcrumbBar(container, {
          onNavigate: (path) => this.navigateTo(path),
          onBack: () => this.goBack(),
          onForward: () => this.goForward(),
          onUp: () => this.goUp(),
          onResetRoot: () => this.navigateTo(""),
          onOpenContentMap: (path) => this.host.onOpenContentMap(path),
        });
        this.breadcrumbs.set(container, bar);
      }

      if (!this.boundContainers.has(container)) {
        this.boundContainers.add(container);
        this.bindExplorerInteractions(container);
        this.observeFolderCollapse(container);
      }

      this.syncSingleToolbarButton(view);
    }
  }

  private bindExplorerInteractions(container: HTMLElement): void {
    const onDblClick = (evt: MouseEvent) => {
      if (!this.active || !this.settings.doubleClickToFocus) return;
      const target = evt.target as HTMLElement | null;
      if (!target) return;
      if (target.closest("input, textarea, [contenteditable='true']")) return;
      if (
        this.settings.ignoreCollapseIconOnDblClick &&
        target.closest(".collapse-icon, .nav-folder-collapse-indicator")
      ) {
        return;
      }

      const folderTitleEl = target.closest<HTMLElement>(
        ".nav-folder-title, .tree-item-self.nav-folder-title"
      );
      if (!folderTitleEl) return;

      const folderPath = normalizeVaultPath(folderTitleEl.dataset?.path);
      if (!folderPath) return;

      const abstractFile = this.app.vault.getAbstractFileByPath(folderPath);
      if (!(abstractFile instanceof TFolder)) return;

      evt.preventDefault();
      evt.stopPropagation();
      this.navigateTo(folderPath);
    };

    const onKeyDown = (evt: KeyboardEvent) => {
      if (!this.active || !this.settings.enableKeyboardNavigation) return;
      const activeEl = document.activeElement;
      if (
        activeEl &&
        activeEl.matches("input, textarea, [contenteditable='true']")
      ) {
        return;
      }

      if (evt.altKey && evt.key === "ArrowLeft") {
        evt.preventDefault();
        this.goBack();
      } else if (evt.altKey && evt.key === "ArrowRight") {
        evt.preventDefault();
        this.goForward();
      } else if (evt.altKey && evt.key === "ArrowUp") {
        evt.preventDefault();
        this.goUp();
      } else if (evt.key === "Escape" && this.currentFocusPath) {
        evt.preventDefault();
        this.navigateTo("");
      }
    };

    const onContextMenu = (evt: MouseEvent) => {
      if (!this.active || !this.currentFocusPath) return;
      const target = evt.target as HTMLElement | null;
      if (!target || !target.closest(".nav-files-container")) return;
      if (
        target.closest(
          ".nav-file-title, .nav-folder-title, .vl-ffe-breadcrumb-bar"
        )
      ) {
        return;
      }

      const focusedFolder = this.app.vault.getAbstractFileByPath(
        this.currentFocusPath
      );
      if (!(focusedFolder instanceof TFolder)) return;

      evt.preventDefault();
      evt.stopImmediatePropagation();

      this.showFocusedBlankContextMenu(evt, focusedFolder);
    };

    const unbindMouseBack = bindMouseBackGoUp(container, {
      isEnabled: () => this.active && this.host.isMouseSideButtonEnabled(),
      onGoUp: () => this.goUp(),
    });

    container.addEventListener("dblclick", onDblClick);
    container.addEventListener("keydown", onKeyDown);
    container.addEventListener("contextmenu", onContextMenu, true);
    this.domCleanups.push(() => {
      unbindMouseBack();
      container.removeEventListener("dblclick", onDblClick);
      container.removeEventListener("keydown", onKeyDown);
      container.removeEventListener("contextmenu", onContextMenu, true);
    });
  }

  /**
   * 钻入聚焦状态下，拦截文件树空白区域右键菜单，将新建文件/文件夹与所有插件扩展项
   * （通过 file-menu 事件）统一归属到当前聚焦目录，而非回退到库根目录。
   */
  private showFocusedBlankContextMenu(
    evt: MouseEvent,
    focusedFolder: TFolder
  ): void {
    const menu = new Menu();

    menu.addItem((item) => {
      item
        .setTitle("新建笔记")
        .setIcon("file-plus-2")
        .onClick(() => {
          void this.createUntitledFileInFolder(focusedFolder, "未命名", "md", "");
        });
    });

    menu.addItem((item) => {
      item
        .setTitle("新建文件夹")
        .setIcon("folder-plus")
        .onClick(() => {
          if (this.host.onRequestCreateFolder) {
            this.host.onRequestCreateFolder(focusedFolder.path);
          } else {
            void this.createUntitledFolderInFolder(focusedFolder, "未命名文件夹");
          }
        });
    });

    menu.addItem((item) => {
      item
        .setTitle("新建画布")
        .setIcon("layout-dashboard")
        .onClick(() => {
          void this.createUntitledFileInFolder(
            focusedFolder,
            "未命名",
            "canvas",
            JSON.stringify({ nodes: [], edges: [] })
          );
        });
    });

    menu.addSeparator();

    menu.addItem((item) => {
      item
        .setTitle("在系统资源管理器中显示")
        .setIcon("external-link")
        .onClick(() => {
          const extendedApp = this.app as unknown as {
            showInFolder?: (filePath: string) => void;
          };
          if (typeof extendedApp.showInFolder === "function") {
            extendedApp.showInFolder(focusedFolder.path);
          }
        });
    });

    menu.addSeparator();

    // 主动触发 Obsidian 标准 file-menu 钩子，让第三方插件（表格、白板等）自动面向当前聚焦目录挂载菜单项
    this.app.workspace.trigger(
      "file-menu",
      menu,
      focusedFolder,
      "file-explorer-context-menu"
    );

    menu.showAtMouseEvent(evt);
  }

  private async createUntitledFileInFolder(
    folder: TFolder,
    baseName: string,
    ext: string,
    content: string
  ): Promise<void> {
    try {
      let candidate = `${folder.path}/${baseName}.${ext}`;
      let idx = 1;
      while (this.app.vault.getAbstractFileByPath(candidate)) {
        candidate = `${folder.path}/${baseName} ${idx}.${ext}`;
        idx++;
      }
      const created = await this.app.vault.create(candidate, content);
      const leaf = this.app.workspace.getLeaf(false);
      await leaf.openFile(created);
      this.scheduleRefresh(80);
    } catch (err) {
      console.error("[vault-lens] 在聚焦目录新建文件失败:", err);
      new Notice("新建文件失败，请检查目录权限");
    }
  }

  private async createUntitledFolderInFolder(
    folder: TFolder,
    baseName: string
  ): Promise<void> {
    try {
      let candidate = `${folder.path}/${baseName}`;
      let idx = 1;
      while (this.app.vault.getAbstractFileByPath(candidate)) {
        candidate = `${folder.path}/${baseName} ${idx}`;
        idx++;
      }
      await this.app.vault.createFolder(candidate);
      this.scheduleRefresh(80);
    } catch (err) {
      console.error("[vault-lens] 在聚焦目录新建文件夹失败:", err);
      new Notice("新建文件夹失败，请检查目录权限");
    }
  }

  public navigateTo(
    rawPath: string,
    recordHistory = true,
    emitToBridge = true
  ): void {
    if (!this.active) return;

    const normalized = normalizeVaultPath(rawPath);
    if (normalized) {
      const target = this.app.vault.getAbstractFileByPath(normalized);
      if (!(target instanceof TFolder)) {
        new Notice(`找不到文件夹：${normalized}`);
        return;
      }
    }

    this.currentFocusPath = normalized;
    if (recordHistory) {
      this.history.push(normalized);
    }

    if (emitToBridge) {
      this.bridge.emit(normalized, "explorer");
    }

    this.applyNavigationRefresh();
  }

  public goBack(): void {
    if (!this.active) return;
    const prev = this.history.back();
    if (prev === null) return;
    this.currentFocusPath = this.findNearestExistingFolder(prev);
    this.bridge.emit(this.currentFocusPath, "explorer");
    this.applyNavigationRefresh();
  }

  public goForward(): void {
    if (!this.active) return;
    const next = this.history.forward();
    if (next === null) return;
    this.currentFocusPath = this.findNearestExistingFolder(next);
    this.bridge.emit(this.currentFocusPath, "explorer");
    this.applyNavigationRefresh();
  }

  public goUp(): void {
    if (!this.active || !this.currentFocusPath) return;
    this.navigateTo(getParentPath(this.currentFocusPath));
  }

  private applyNavigationRefresh(): void {
    if (this.currentFocusPath) {
      this.armFocusExpandGuard();
    } else {
      this.cancelFocusExpandGuard();
    }
    this.refreshAllExplorers({ resetScroll: true });
  }

  private cancelFocusExpandGuard(): void {
    this.focusGuardGeneration++;
    this.focusExpandGuardUntil = 0;
    if (this.focusGuardRafId !== null) {
      window.cancelAnimationFrame(this.focusGuardRafId);
      this.focusGuardRafId = null;
    }
    if (this.focusGuardTimer !== null) {
      window.clearTimeout(this.focusGuardTimer);
      this.focusGuardTimer = null;
    }
  }

  private armFocusExpandGuard(): void {
    this.cancelFocusExpandGuard();
    const generation = this.focusGuardGeneration;
    this.focusExpandGuardUntil = Date.now() + FOCUS_EXPAND_GUARD_MS;

    queueMicrotask(() => {
      if (
        !this.active ||
        generation !== this.focusGuardGeneration ||
        !this.currentFocusPath
      ) {
        return;
      }
      this.repairFocusChainAllExplorers();
    });

    this.focusGuardRafId = window.requestAnimationFrame(() => {
      this.focusGuardRafId = null;
      if (
        !this.active ||
        generation !== this.focusGuardGeneration ||
        !this.currentFocusPath
      ) {
        return;
      }
      this.repairFocusChainAllExplorers();
    });

    this.focusGuardTimer = window.setTimeout(() => {
      this.focusGuardTimer = null;
      if (
        !this.active ||
        generation !== this.focusGuardGeneration ||
        !this.currentFocusPath
      ) {
        return;
      }
      this.repairFocusChainAllExplorers();
    }, FOCUS_RECHECK_DELAY_MS);
  }

  private repairFocusChainAllExplorers(): void {
    for (const explorer of this.getFileExplorers()) {
      this.repairFocusChainForExplorer(
        explorer.view as unknown as FileExplorerViewLike
      );
    }
  }

  private repairFocusChainForExplorer(view: FileExplorerViewLike): boolean {
    if (!this.currentFocusPath || this.isRepairingFocusChain) return false;
    const fileItems = view.fileItems;
    if (!fileItems) return false;

    const focusPath = this.currentFocusPath;
    const inGuardWindow = Date.now() < this.focusExpandGuardUntil;
    let repaired = false;
    this.isRepairingFocusChain = true;

    try {
      for (const ancestorPath of getAncestorPaths(focusPath)) {
        const item = fileItems[ancestorPath || "/"] ?? fileItems[ancestorPath];
        if (
          shouldProtectExpandedFolder(
            item,
            "ancestor",
            this.settings.hideFocusedFolderHeader,
            inGuardWindow
          ) &&
          ensureFolderItemExpanded(item)
        ) {
          repaired = true;
        }
      }

      const focusedItem = fileItems[focusPath];
      if (
        shouldProtectExpandedFolder(
          focusedItem,
          "focused",
          this.settings.hideFocusedFolderHeader,
          inGuardWindow
        ) &&
        ensureFolderItemExpanded(focusedItem)
      ) {
        repaired = true;
      }
    } finally {
      this.isRepairingFocusChain = false;
    }

    if (repaired) {
      syncExplorerVirtualScroll(view, true);
      this.scheduleAncestorHighlight(25);
    }
    return repaired;
  }

  private findNearestExistingFolder(path: string): string {
    let cursor = normalizeVaultPath(path);
    while (cursor) {
      const entry = this.app.vault.getAbstractFileByPath(cursor);
      if (entry instanceof TFolder) return cursor;
      cursor = getParentPath(cursor);
    }
    return "";
  }

  public refreshAllExplorers(options?: { resetScroll?: boolean }): void {
    if (!this.active) return;

    const explorers = this.getFileExplorers();
    const focusPath = this.currentFocusPath;
    const isFocused = focusPath.length > 0;
    const resetScroll = options?.resetScroll ?? false;

    let childCount: number | undefined;
    if (isFocused) {
      const folder = this.app.vault.getAbstractFileByPath(focusPath);
      if (folder instanceof TFolder) {
        childCount = folder.children.length;
      }
    }

    for (const explorer of explorers) {
      const view = explorer.view as unknown as FileExplorerViewLike;
      const container = view.containerEl;
      const fileItems = view.fileItems;
      const breadcrumb = this.breadcrumbs.get(container);

      breadcrumb?.render({
        currentPath: focusPath,
        vaultName: this.app.vault.getName(),
        canBack: this.history.canBack,
        canForward: this.history.canForward,
        alwaysShow: this.settings.alwaysShowBreadcrumb,
        childCount,
      });

      if (!isFocused) {
        this.clearExplorerStyles(view);
        if (resetScroll) {
          const scrollArea = container.querySelector(".nav-files-container");
          if (scrollArea) scrollArea.scrollTop = 0;
        }
        syncExplorerVirtualScroll(view, true);
      } else {
        container.classList.add(ROOT_ACTIVE_CLASS);
        container.classList.toggle(
          HIDE_HEADER_CLASS,
          this.settings.hideFocusedFolderHeader
        );

        if (fileItems) {
          for (const ancestorPath of getAncestorPaths(focusPath)) {
            ensureFolderItemExpanded(
              fileItems[ancestorPath || "/"] ?? fileItems[ancestorPath]
            );
          }
          ensureFolderItemExpanded(fileItems[focusPath]);

          for (const key of Object.keys(fileItems)) {
            const item = fileItems[key];
            if (!item?.el) continue;
            item.el.classList.remove(...ITEM_CLASSES);
            const visibility = getItemVisibility(focusPath, key);
            switch (visibility) {
              case "hidden":
                item.el.classList.add("vl-ffe-item-hidden");
                break;
              case "ancestor":
                item.el.classList.add("vl-ffe-item-ancestor");
                break;
              case "focused":
                item.el.classList.add("vl-ffe-item-focused");
                break;
              case "descendant":
                item.el.classList.add("vl-ffe-item-descendant");
                break;
            }
          }
        }

        if (resetScroll) {
          const scrollArea = container.querySelector(".nav-files-container");
          if (scrollArea) scrollArea.scrollTop = 0;
        }
        syncExplorerVirtualScroll(view, true);
      }

      this.updateToolbarButtonState(container, isFocused);
    }

    this.updateActiveAncestorHighlight();
  }

  private observeFolderCollapse(container: HTMLElement): void {
    const filesContainer =
      container.querySelector(".nav-files-container") ?? container;

    const observer = new MutationObserver((mutations) => {
      if (!this.active) return;
      let needAncestorHighlight = false;
      let needFocusChainRepair = false;

      for (const m of mutations) {
        if (m.type === "childList") {
          if (this.currentFocusPath && m.removedNodes.length > 0) {
            const targetEl = m.target as HTMLElement;
            if (
              targetEl?.classList?.contains("vl-ffe-item-focused") ||
              targetEl?.classList?.contains("vl-ffe-item-ancestor")
            ) {
              needFocusChainRepair = true;
            }
          }
          continue;
        }
        if (m.type === "attributes" && m.attributeName === "class") {
          const el = m.target as HTMLElement;
          if (
            el.classList.contains("nav-folder") ||
            el.classList.contains("tree-item")
          ) {
            needAncestorHighlight = true;
          }
        }
      }

      if (needFocusChainRepair) {
        const explorer = this.getFileExplorers().find(
          (leaf) => leaf.view.containerEl === container
        );
        if (explorer) {
          this.repairFocusChainForExplorer(
            explorer.view as unknown as FileExplorerViewLike
          );
        }
      }

      if (needAncestorHighlight) {
        this.scheduleAncestorHighlight(25);
      }
    });

    observer.observe(filesContainer, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    this.collapseObservers.push(observer);
  }

  private clearAncestorHighlights(view: FileExplorerViewLike): void {
    view.containerEl
      .querySelectorAll(`.${ACTIVE_ANCESTOR_CLASS}`)
      .forEach((el) => el.classList.remove(ACTIVE_ANCESTOR_CLASS));
  }

  private updateActiveAncestorHighlight(): void {
    const activeFile = this.app.workspace.getActiveFile();
    const enabled = this.settings.highlightCollapsedActiveAncestor;

    for (const explorer of this.getFileExplorers()) {
      const view = explorer.view as unknown as FileExplorerViewLike;
      this.clearAncestorHighlights(view);
      if (!enabled || !activeFile) continue;

      const fileItems = view.fileItems;
      if (!fileItems) continue;

      const targetFolderPath = findDeepestVisibleCollapsedAncestor(
        activeFile.path,
        this.currentFocusPath,
        (folderPath) => {
          const item = fileItems[folderPath];
          if (!item) return false;
          return Boolean(
            item.collapsed || item.el?.classList.contains("is-collapsed")
          );
        }
      );

      if (!targetFolderPath) continue;
      const targetItem: ExplorerFileItemLike | undefined =
        fileItems[targetFolderPath];
      const titleEl =
        targetItem?.selfEl ??
        targetItem?.titleEl ??
        targetItem?.el?.querySelector<HTMLElement>(
          ":scope > .nav-folder-title, :scope > .tree-item-self"
        );
      titleEl?.classList.add(ACTIVE_ANCESTOR_CLASS);
    }
  }

  private clearExplorerStyles(view: FileExplorerViewLike): void {
    const container = view.containerEl;
    container.classList.remove(ROOT_ACTIVE_CLASS, HIDE_HEADER_CLASS);
    const fileItems = view.fileItems;
    if (!fileItems) return;
    for (const key of Object.keys(fileItems)) {
      fileItems[key]?.el?.classList.remove(...ITEM_CLASSES);
    }
  }

  public syncToolbarButtons(): void {
    for (const explorer of this.getFileExplorers()) {
      this.syncSingleToolbarButton(
        explorer.view as unknown as FileExplorerViewLike
      );
    }
  }

  private syncSingleToolbarButton(view: FileExplorerViewLike): void {
    const container = view.containerEl;
    const existing = container.querySelector(`.${FOCUS_BUTTON_CLASS}`);
    if (!this.settings.showToolbarFocusButton) {
      existing?.remove();
      return;
    }
    if (existing) {
      this.updateToolbarButtonState(container, this.currentFocusPath.length > 0);
      return;
    }

    const navButtons = container.querySelector(".nav-buttons-container");
    if (!navButtons) return;

    const btn = document.createElement("div");
    btn.className = `nav-action-button clickable-icon ${FOCUS_BUTTON_CLASS}`;
    const onClick = () => {
      if (this.currentFocusPath) {
        this.navigateTo("");
        return;
      }
      const activeFile = this.app.workspace.getActiveFile();
      if (!activeFile) {
        new Notice("当前没有打开的笔记，可双击任意文件夹进入聚焦。");
        return;
      }
      const parentPath = getParentPath(activeFile.path);
      if (!parentPath) {
        new Notice("当前笔记已位于根目录。");
        return;
      }
      this.navigateTo(parentPath);
    };
    btn.addEventListener("click", onClick);
    this.domCleanups.push(() => btn.removeEventListener("click", onClick));

    navButtons.appendChild(btn);
    this.updateToolbarButtonState(container, this.currentFocusPath.length > 0);
  }

  private updateToolbarButtonState(
    container: HTMLElement,
    isFocused: boolean
  ): void {
    const btn = container.querySelector<HTMLElement>(`.${FOCUS_BUTTON_CLASS}`);
    if (!btn) return;
    setIcon(btn, isFocused ? "folder-output" : "folder-search");
    btn.classList.toggle("is-active", isFocused);
    btn.setAttribute(
      "aria-label",
      isFocused
        ? `退出文件夹聚焦（当前：${this.currentFocusPath}）`
        : "聚焦到当前笔记所在文件夹"
    );
  }

  private populateContextMenu(menu: Menu, file: TAbstractFile): void {
    if (file instanceof TFolder) {
      const normalized = normalizeVaultPath(file.path);
      const isSame = this.currentFocusPath === normalized;
      menu.addItem((item) => {
        item
          .setTitle(isSame ? "退出当前文件夹聚焦" : "进入此文件夹聚焦")
          .setIcon(isSame ? "folder-output" : "folder-open")
          .onClick(() => {
            this.navigateTo(isSame ? "" : normalized);
          });
      });
    } else if (file instanceof TFile && this.settings.showFileContextMenu) {
      const parentPath = getParentPath(file.path);
      if (!parentPath) return;
      const isSame = this.currentFocusPath === parentPath;
      menu.addItem((item) => {
        item
          .setTitle(isSame ? "退出当前文件夹聚焦" : "聚焦到此文件所在文件夹")
          .setIcon(isSame ? "folder-output" : "folder-open")
          .onClick(() => {
            this.navigateTo(isSame ? "" : parentPath);
          });
      });
    }
  }
}

