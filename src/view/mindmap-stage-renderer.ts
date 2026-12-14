import { App, Menu, Notice, TFile, TFolder, setIcon } from "obsidian";
import type {
  FilteredFolderNode,
  OutlineDepth,
  VaultLensViewState,
} from "../types";
import {
  buildEmbeddedMindMapPayload,
  getEmbeddedMindMapAvailability,
} from "../core/mindmap-bridge";
import type {
  EmbeddedMindMapHandle,
  MindMapNodeTarget,
  VirtualMindNode,
} from "../core/mindmap-exporter";
import {
  copyToClipboard,
  createClickable,
  openFileOrHeading,
  showFileContextMenu,
  showFolderContextMenu,
} from "./ui-helpers";

export interface MindMapStageCallbacks {
  onDrillDown: (folderPath: string) => void;
  onGoUp: () => void;
  onTogglePinFolder: (folderPath: string) => void;
  onCreateNewNote: (folderPath: string) => void;
  onCreateNewFolder: (folderPath: string) => void;
  onDeleteFile: (file: TFile) => void;
  onDeleteFolder: (folder: TFolder) => void;
  onPopOutMindMap: (folder?: FilteredFolderNode) => void;
  onCollapseStateChange: () => void;
}

export interface MindMapStageRenderInput {
  folder: FilteredFolderNode;
  state: VaultLensViewState;
  rootTitle: string;
  headingDepth: OutlineDepth;
  onlyMatched: boolean;
}

/**
 * Vault-Lens 内联导图画布控制器：
 * 在主视图 .vl-body 中直接挂载 MindMap Lens 嵌入式画布，
 * 完整继承 Folder Focus 双向钻入、搜索/筛选联动、右键菜单与极简悬浮控制胶囊。
 */
export class MindMapStageController {
  private readonly app: App;
  private readonly callbacks: MindMapStageCallbacks;

  private stageEl: HTMLElement | null = null;
  private hostEl: HTMLElement | null = null;
  private focusChipEl: HTMLElement | null = null;
  private layoutBtnEl: HTMLElement | null = null;
  private layoutLabelEl: HTMLElement | null = null;

  private handle: EmbeddedMindMapHandle | null = null;
  private nodeTargets = new Map<string, MindMapNodeTarget>();
  private lastFolderPath: string | null = null;
  private lastMarkdown = "";
  private lastRootTitle = "";
  private lastFolder: FilteredFolderNode | null = null;
  private lastState: VaultLensViewState | null = null;
  private isCollapsedAll = false;

  constructor(app: App, callbacks: MindMapStageCallbacks) {
    this.app = app;
    this.callbacks = callbacks;
  }

  public isMountedIn(containerEl: HTMLElement): boolean {
    return Boolean(this.stageEl && this.stageEl.parentElement === containerEl);
  }

  public isCollapsed(): boolean {
    return this.isCollapsedAll;
  }

  public hasActiveHandle(): boolean {
    return this.handle !== null;
  }

  public render(
    containerEl: HTMLElement,
    input: MindMapStageRenderInput
  ): void {
    const { folder, state, rootTitle, headingDepth, onlyMatched } = input;
    this.lastFolder = folder;
    this.lastState = state;
    this.lastRootTitle = rootTitle;

    const availability = getEmbeddedMindMapAvailability(this.app);
    const { exported, updateOptions } = buildEmbeddedMindMapPayload(folder, {
      rootTitle,
      headingDepth,
      onlyMatched,
      resetView: this.lastFolderPath !== folder.path,
    });
    this.lastMarkdown = exported.markdown;
    this.nodeTargets = exported.nodeTargets;

    if (availability.state !== "ready") {
      this.destroy();
      containerEl.empty();
      this.renderFallback(containerEl, availability.state, exported.markdown);
      return;
    }

    if (exported.nodeCount <= 1) {
      this.destroy();
      containerEl.empty();
      this.renderEmpty(containerEl, onlyMatched);
      return;
    }

    const folderChanged = this.lastFolderPath !== folder.path;
    this.lastFolderPath = folder.path;

    // 复用已挂载画布执行热更新，避免每次筛选/刷新闪屏重建
    if (this.handle && this.isMountedIn(containerEl)) {
      this.handle.update({
        ...updateOptions,
        resetView: folderChanged,
      });
      if (folderChanged) {
        this.isCollapsedAll = false;
      }
      this.syncLayoutButtonLabel();
      return;
    }

    // 首次进入导图模式或容器重建：初始化舞台、宿主与悬浮胶囊
    this.destroy();
    containerEl.empty();

    this.stageEl = containerEl.createDiv({ cls: "vl-mindmap-stage" });
    this.hostEl = this.stageEl.createDiv({ cls: "vl-mindmap-host" });
    this.focusChipEl = this.stageEl.createDiv({
      cls: "vl-mm-focus-chip vl-hidden",
    });

    this.renderFloatingControls(this.stageEl);

    this.handle = availability.mount(
      this.hostEl,
      { ...updateOptions, resetView: true },
      {
        onNodeContextMenu: (node, evt) => this.handleNodeContextMenu(node, evt),
        getInspectorAction: (node) => this.getNodeInspectorAction(node),
        onFocusBranchChange: (focusedNode) =>
          this.renderFocusChip(focusedNode),
      }
    );

    this.isCollapsedAll = false;
    this.syncLayoutButtonLabel();

    if (exported.truncated) {
      new Notice(
        `导图节点较多，已截断至前 ${exported.nodeCount} 个节点（可先钻入子目录或切回「仅文件」模式）`
      );
    }
  }

  public toggleCollapseAll(): void {
    if (!this.handle) return;
    if (this.isCollapsedAll) {
      this.handle.expandToLevel(Infinity);
      this.isCollapsedAll = false;
    } else {
      this.handle.collapseToRoot();
      this.isCollapsedAll = true;
    }
    this.callbacks.onCollapseStateChange();
  }

  public destroy(): void {
    if (this.handle) {
      this.handle.destroy();
      this.handle = null;
    }
    if (this.stageEl) {
      this.stageEl.remove();
      this.stageEl = null;
    }
    this.hostEl = null;
    this.focusChipEl = null;
    this.layoutBtnEl = null;
    this.layoutLabelEl = null;
    this.nodeTargets.clear();
    this.lastFolderPath = null;
    this.isCollapsedAll = false;
  }

  private renderFloatingControls(stageEl: HTMLElement): void {
    const bar = stageEl.createDiv({ cls: "vl-mm-float-controls" });
    bar.addEventListener("pointerdown", (e) => e.stopPropagation());
    bar.addEventListener("wheel", (e) => e.stopPropagation(), {
      passive: true,
    });

    this.layoutBtnEl = createClickable(
      bar,
      {
        cls: "vl-mm-pill-btn",
        title: "切换导图布局方向（右向 / 平衡）",
      },
      () => {
        if (!this.handle) return;
        const next =
          this.handle.getLayoutDirection() === "right" ? "balanced" : "right";
        this.handle.setLayoutDirection(next);
        this.syncLayoutButtonLabel();
      }
    );
    const layoutIcon = this.layoutBtnEl.createSpan({ cls: "vl-btn-icon-sm" });
    setIcon(layoutIcon, "git-fork");
    this.layoutLabelEl = this.layoutBtnEl.createSpan({ text: "右向" });

    const depthBtn = createClickable(
      bar,
      {
        cls: "vl-mm-pill-btn",
        title: "按层级快速展开或收起导图",
      },
      (e) => {
        if (!this.handle) return;
        const menu = new Menu();
        menu.addItem((item) =>
          item
            .setTitle("展开 1 层")
            .setIcon("chevron-right")
            .onClick(() => {
              this.handle?.expandToLevel(1);
              this.isCollapsedAll = false;
              this.callbacks.onCollapseStateChange();
            })
        );
        menu.addItem((item) =>
          item
            .setTitle("展开 2 层")
            .setIcon("chevrons-right")
            .onClick(() => {
              this.handle?.expandToLevel(2);
              this.isCollapsedAll = false;
              this.callbacks.onCollapseStateChange();
            })
        );
        menu.addItem((item) =>
          item
            .setTitle("展开 3 层")
            .setIcon("list-tree")
            .onClick(() => {
              this.handle?.expandToLevel(3);
              this.isCollapsedAll = false;
              this.callbacks.onCollapseStateChange();
            })
        );
        menu.addItem((item) =>
          item
            .setTitle("全部展开")
            .setIcon("chevrons-up-down")
            .onClick(() => {
              this.handle?.expandToLevel(Infinity);
              this.isCollapsedAll = false;
              this.callbacks.onCollapseStateChange();
            })
        );
        menu.addSeparator();
        menu.addItem((item) =>
          item
            .setTitle("收起到根节点")
            .setIcon("chevrons-down-up")
            .onClick(() => {
              this.handle?.collapseToRoot();
              this.isCollapsedAll = true;
              this.callbacks.onCollapseStateChange();
            })
        );
        menu.showAtMouseEvent(e);
      }
    );
    const depthIcon = depthBtn.createSpan({ cls: "vl-btn-icon-sm" });
    setIcon(depthIcon, "layers");
    depthBtn.createSpan({ text: "层数" });

    const fitBtn = createClickable(
      bar,
      {
        cls: "vl-mm-pill-btn vl-mm-pill-icon",
        ariaLabel: "适应屏幕",
        title: "适应屏幕居中显示",
      },
      () => this.handle?.fitToScreen()
    );
    setIcon(fitBtn, "maximize-2");

    const exportBtn = createClickable(
      bar,
      {
        cls: "vl-mm-pill-btn vl-mm-pill-icon",
        ariaLabel: "导出导图",
        title: "导出为 SVG / PNG 或复制 Markdown",
      },
      (e) => {
        const menu = new Menu();
        menu.addItem((item) =>
          item
            .setTitle("导出 SVG 矢量图")
            .setIcon("file-code")
            .onClick(() => this.handle?.exportSvg(this.lastRootTitle))
        );
        menu.addItem((item) =>
          item
            .setTitle("导出高清 PNG 图片")
            .setIcon("image")
            .onClick(() => {
              void this.handle?.exportPng(this.lastRootTitle);
            })
        );
        menu.addSeparator();
        menu.addItem((item) =>
          item
            .setTitle("复制当前导图 Markdown")
            .setIcon("copy")
            .onClick(() =>
              copyToClipboard(this.lastMarkdown, "已复制导图 Markdown")
            )
        );
        menu.showAtMouseEvent(e);
      }
    );
    setIcon(exportBtn, "download");

    const popOutBtn = createClickable(
      bar,
      {
        cls: "vl-mm-pill-btn vl-mm-pill-icon",
        ariaLabel: "在独立页签弹出完整导图",
        title: "在独立页签中弹出 MindMap Lens 完整视图（含样式/筛选栏与大纲视图）",
      },
      () => this.callbacks.onPopOutMindMap()
    );
    setIcon(popOutBtn, "external-link");
  }

  private syncLayoutButtonLabel(): void {
    if (!this.layoutLabelEl || !this.handle) return;
    const isBalanced = this.handle.getLayoutDirection() === "balanced";
    this.layoutLabelEl.setText(isBalanced ? "平衡" : "右向");
  }

  private renderFocusChip(focusedNode: VirtualMindNode | null): void {
    if (!this.focusChipEl) return;
    this.focusChipEl.empty();
    if (!focusedNode) {
      this.focusChipEl.addClass("vl-hidden");
      return;
    }
    this.focusChipEl.removeClass("vl-hidden");
    this.focusChipEl.createSpan({
      cls: "vl-mm-focus-text",
      text: `聚焦分支：${focusedNode.title}`,
    });
    createClickable(
      this.focusChipEl,
      {
        cls: "vl-mm-focus-reset",
        text: "恢复当前范围",
      },
      () => this.handle?.clearFocusSubtree()
    );
  }

  private getNodeInspectorAction(
    node: VirtualMindNode
  ): { label: string; onClick: () => void } | null {
    const target = this.nodeTargets.get(node.id);
    if (!target) return null;

    if (target.kind === "folder") {
      return {
        label: "钻入此目录",
        onClick: () => this.callbacks.onDrillDown(target.folder.path),
      };
    }

    if (target.kind === "root" && target.folder.path !== "") {
      return {
        label: "返回上一级",
        onClick: () => this.callbacks.onGoUp(),
      };
    }

    return null;
  }

  private handleNodeContextMenu(node: VirtualMindNode, evt: MouseEvent): void {
    const target = this.nodeTargets.get(node.id);
    if (!target) return;

    if (target.kind === "folder") {
      const isPinned =
        this.lastState?.pinnedFolders.includes(target.folder.path) ?? false;
      showFolderContextMenu(
        this.app,
        evt,
        target.folder,
        isPinned,
        this.callbacks.onDrillDown,
        this.callbacks.onTogglePinFolder,
        this.callbacks.onCreateNewNote,
        this.callbacks.onCreateNewFolder,
        this.callbacks.onDeleteFolder,
        (folderNode) => this.callbacks.onPopOutMindMap(folderNode)
      );
      return;
    }

    if (target.kind === "file") {
      showFileContextMenu(
        this.app,
        evt,
        target.file.file,
        this.callbacks.onDeleteFile
      );
      return;
    }

    if (target.kind === "heading") {
      const menu = new Menu();
      const targetBase = target.file.path.replace(/\.md$/i, "");
      const linkText = `[[${targetBase}#${target.heading}]]`;
      menu.addItem((item) =>
        item
          .setTitle("跳转到此标题")
          .setIcon("file-text")
          .onClick(() =>
            openFileOrHeading(this.app, target.file.file, target.heading, false)
          )
      );
      menu.addItem((item) =>
        item
          .setTitle("在新标签页打开此标题")
          .setIcon("external-link")
          .onClick(() =>
            openFileOrHeading(this.app, target.file.file, target.heading, true)
          )
      );
      menu.addSeparator();
      menu.addItem((item) =>
        item
          .setTitle("复制标题双链")
          .setIcon("link")
          .onClick(() => copyToClipboard(linkText, "已复制标题双链"))
      );
      menu.showAtMouseEvent(evt);
      return;
    }

    // root 节点右键菜单
    const menu = new Menu();
    const currentPath = target.folder.path;
    if (currentPath) {
      menu.addItem((item) =>
        item
          .setTitle("返回上一级目录")
          .setIcon("arrow-up")
          .onClick(() => this.callbacks.onGoUp())
      );
      menu.addSeparator();
    }
    menu.addItem((item) =>
      item
        .setTitle("在当前目录新建笔记")
        .setIcon("file-plus-2")
        .onClick(() => this.callbacks.onCreateNewNote(currentPath))
    );
    menu.addItem((item) =>
      item
        .setTitle("在当前目录新建文件夹")
        .setIcon("folder-plus")
        .onClick(() => this.callbacks.onCreateNewFolder(currentPath))
    );
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("在独立页签中弹出导图")
        .setIcon("external-link")
        .onClick(() => this.callbacks.onPopOutMindMap(this.lastFolder ?? undefined))
    );
    menu.showAtMouseEvent(evt);
  }

  private renderFallback(
    containerEl: HTMLElement,
    reason: "missing" | "outdated",
    markdown: string
  ): void {
    const box = containerEl.createDiv({ cls: "vl-mm-fallback" });
    const iconEl = box.createDiv({ cls: "vl-mm-fallback-icon" });
    setIcon(iconEl, "git-fork");

    box.createDiv({
      cls: "vl-mm-fallback-title",
      text:
        reason === "missing"
          ? "导图模式需要启用 MindMap Lens 插件"
          : "当前 MindMap Lens 版本尚未支持内联嵌入模式",
    });

    box.createDiv({
      cls: "vl-mm-fallback-desc",
      text:
        reason === "missing"
          ? "请在 Obsidian「第三方插件」中安装并开启 MindMap Lens，之后即可在 Vault-Lens 内无缝切换导图视图并双向联动 Folder Focus。"
          : "请更新或重新加载 MindMap Lens 插件后再切回导图模式。",
    });

    const actions = box.createDiv({ cls: "vl-mm-fallback-actions" });
    createClickable(
      actions,
      {
        cls: "vl-mm-fallback-btn",
        text: "复制当前目录导图 Markdown",
      },
      () => copyToClipboard(markdown, "已复制当前目录导图 Markdown")
    );
  }

  private renderEmpty(containerEl: HTMLElement, onlyMatched: boolean): void {
    const box = containerEl.createDiv({ cls: "vl-mm-fallback" });
    const iconEl = box.createDiv({ cls: "vl-mm-fallback-icon" });
    setIcon(iconEl, "folder-open");
    box.createDiv({
      cls: "vl-mm-fallback-title",
      text: onlyMatched ? "当前筛选条件下无匹配节点" : "当前目录为空",
    });
    box.createDiv({
      cls: "vl-mm-fallback-desc",
      text: onlyMatched
        ? "尝试调整顶栏搜索词、标签或文件类型筛选条件。"
        : "可在当前目录新建笔记或文件夹以生成导图。",
    });
  }
}
