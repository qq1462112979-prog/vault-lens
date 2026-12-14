import { setIcon } from "obsidian";
import type { FolderNode, VaultLensViewState } from "../types";
import { createClickable } from "./ui-helpers";

export interface DrawerCallbacks {
  onSelectFolder: (folderPath: string) => void;
  onToggleExpand: (folderPath: string) => void;
  onUnpinFolder: (folderPath: string) => void;
  onCloseDrawer: () => void;
}

export class TopicDrawerRenderer {
  private containerEl: HTMLElement;
  private callbacks: DrawerCallbacks;

  constructor(containerEl: HTMLElement, callbacks: DrawerCallbacks) {
    this.containerEl = containerEl;
    this.callbacks = callbacks;
  }

  public render(
    rootTree: FolderNode,
    state: VaultLensViewState,
    hidden = false
  ): void {
    this.containerEl.empty();
    this.containerEl.toggleClass("vl-hidden", hidden);
    const shouldOpen = !hidden && state.drawerOpen;
    this.containerEl.toggleClass("is-open", shouldOpen);

    if (!shouldOpen) return;

    const headEl = this.containerEl.createDiv({ cls: "vl-drawer-header" });
    headEl.createSpan({ cls: "vl-drawer-title", text: "专题快选" });
    const closeBtn = createClickable(
      headEl,
      { cls: "vl-icon-btn", ariaLabel: "收起抽屉", title: "收起抽屉" },
      () => this.callbacks.onCloseDrawer()
    );
    setIcon(closeBtn, "panel-left-close");

    const scrollEl = this.containerEl.createDiv({ cls: "vl-drawer-scroll" });

    // 1. 常用专题（固定收藏）
    if (state.pinnedFolders.length > 0) {
      const favSection = scrollEl.createDiv({ cls: "vl-drawer-section" });
      const favLabel = favSection.createDiv({ cls: "vl-drawer-section-label" });
      const pinIcon = favLabel.createSpan({ cls: "vl-drawer-label-icon" });
      setIcon(pinIcon, "pin");
      favLabel.createSpan({ text: "常用专题" });

      for (const pinnedPath of state.pinnedFolders) {
        const name = pinnedPath.split("/").pop() || pinnedPath;
        const isActive = state.focusedFolderPath === pinnedPath;
        const row = favSection.createDiv({
          cls: `vl-drawer-fav-row ${isActive ? "is-active" : ""}`,
        });

        const btn = createClickable(
          row,
          { cls: "vl-drawer-item-btn", title: pinnedPath },
          () => this.callbacks.onSelectFolder(pinnedPath)
        );
        btn.createSpan({ cls: "vl-drawer-item-name", text: name });
        if (isActive) {
          btn.createSpan({ cls: "vl-active-dot" });
        }

        const unpinBtn = createClickable(
          row,
          { cls: "vl-drawer-unpin-btn", ariaLabel: "取消固定", title: "取消固定" },
          (e) => {
            e.stopPropagation();
            this.callbacks.onUnpinFolder(pinnedPath);
          }
        );
        setIcon(unpinBtn, "x");
      }
    }

    // 2. 知识目录树
    const treeSection = scrollEl.createDiv({ cls: "vl-drawer-section" });
    treeSection.createDiv({
      cls: "vl-drawer-section-label",
      text: "知识目录",
    });

    const rootActive = state.focusedFolderPath === "";
    const rootBtn = createClickable(
      treeSection,
      { cls: `vl-drawer-tree-row ${rootActive ? "is-active" : ""}` },
      () => this.callbacks.onSelectFolder("")
    );
    const rootIcon = rootBtn.createSpan({ cls: "vl-drawer-tree-icon" });
    setIcon(rootIcon, "home");
    rootBtn.createSpan({
      cls: "vl-drawer-item-name",
      text: rootTree.name || "全库",
    });
    rootBtn.createSpan({
      cls: "vl-drawer-count",
      text: String(rootTree.totalFileCount),
    });

    const ancestorPaths = new Set<string>();
    if (state.focusedFolderPath) {
      const parts = state.focusedFolderPath.split("/");
      let acc = "";
      for (let i = 0; i < parts.length - 1; i++) {
        acc = acc ? `${acc}/${parts[i]}` : parts[i];
        ancestorPaths.add(acc);
      }
    }

    const expandedSet = new Set<string>(state.expandedDrawerFolders);
    for (const sub of rootTree.subfolders) {
      this.renderTreeBranch(
        treeSection,
        sub,
        0,
        state.focusedFolderPath,
        expandedSet,
        ancestorPaths
      );
    }
  }

  private renderTreeBranch(
    parentEl: HTMLElement,
    folder: FolderNode,
    depth: number,
    focusedPath: string,
    expandedSet: Set<string>,
    ancestorPaths: Set<string>
  ): void {
    const hasChildren = folder.subfolders.length > 0;
    const isExpanded =
      hasChildren &&
      (expandedSet.has(folder.path) || ancestorPaths.has(folder.path));
    const isActive = focusedPath === folder.path;

    const row = parentEl.createDiv({
      cls: `vl-drawer-tree-row ${isActive ? "is-active" : ""}`,
    });
    row.style.paddingLeft = `${10 + depth * 14}px`;

    if (hasChildren) {
      const chevron = createClickable(
        row,
        { cls: "vl-drawer-chevron", ariaLabel: isExpanded ? "收起" : "展开" },
        (e) => {
          e.stopPropagation();
          this.callbacks.onToggleExpand(folder.path);
        }
      );
      setIcon(chevron, isExpanded ? "chevron-down" : "chevron-right");
    } else {
      row.createSpan({ cls: "vl-drawer-chevron-spacer" });
    }

    const navBtn = createClickable(
      row,
      { cls: "vl-drawer-item-btn", title: folder.path },
      () => this.callbacks.onSelectFolder(folder.path)
    );
    navBtn.createSpan({ cls: "vl-drawer-item-name", text: folder.name });
    navBtn.createSpan({
      cls: "vl-drawer-count",
      text: String(folder.totalFileCount),
    });

    if (isExpanded) {
      for (const child of folder.subfolders) {
        this.renderTreeBranch(
          parentEl,
          child,
          depth + 1,
          focusedPath,
          expandedSet,
          ancestorPaths
        );
      }
    }
  }
}
