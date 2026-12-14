import { App, HoverParent, Menu, TFile, TFolder, setIcon } from "obsidian";
import type {
  FilteredFileNode,
  HeadingItem,
  OutlineDepth,
  SupportedFileKind,
} from "../types";

export const VIEW_TYPE_VAULT_LENS = "vault-lens-view";

export interface ClickableOptions {
  cls?: string;
  text?: string;
  title?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * 创建语义化可点击容器（<div role="button">），从根源避免 Obsidian 与第三方主题对
 * 原生 <button> 注入灰底、居中对齐与固定高度的全局样式劫持，同时保留键盘 Enter/Space 操作。
 */
export function createClickable(
  parentEl: HTMLElement,
  opts: ClickableOptions = {},
  onClick?: (e: MouseEvent) => void
): HTMLDivElement {
  const attr: Record<string, string> = {
    role: "button",
    tabindex: opts.disabled ? "-1" : "0",
  };
  if (opts.title) attr.title = opts.title;
  if (opts.ariaLabel) attr["aria-label"] = opts.ariaLabel;
  if (opts.disabled) attr["aria-disabled"] = "true";

  const el = parentEl.createDiv({
    cls: opts.cls ? `vl-click ${opts.cls}` : "vl-click",
    text: opts.text,
    attr,
  });

  if (onClick && !opts.disabled) {
    el.addEventListener("click", onClick);
    el.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        el.click();
      }
    });
  }

  return el;
}

export function setFileKindIcon(
  el: HTMLElement,
  kind: SupportedFileKind,
  isEntryNote: boolean
): void {
  if (isEntryNote) {
    setIcon(el, "star");
    el.addClass("vl-icon-entry");
    return;
  }

  switch (kind) {
    case "markdown":
      setIcon(el, "file-text");
      el.addClass("vl-icon-md");
      break;
    case "canvas":
      setIcon(el, "layout-dashboard");
      el.addClass("vl-icon-canvas");
      break;
    case "sheet":
      setIcon(el, "table");
      el.addClass("vl-icon-sheet");
      break;
    case "pdf":
      setIcon(el, "file-type");
      el.addClass("vl-icon-pdf");
      break;
    default:
      setIcon(el, "file");
      el.addClass("vl-icon-other");
      break;
  }
}

export function openFileOrHeading(
  app: App,
  file: TFile,
  heading?: string,
  newTab = false
): void {
  const linkText = heading ? `${file.path}#${heading}` : file.path;
  void app.workspace.openLinkText(linkText, "", newTab);
}

export function bindHoverPreview(
  app: App,
  hoverParent: HoverParent,
  targetEl: HTMLElement,
  file: TFile,
  heading?: string
): void {
  const linktext = heading ? `${file.path}#${heading}` : file.path;
  targetEl.addEventListener("mouseenter", (event) => {
    app.workspace.trigger("hover-link", {
      event,
      source: VIEW_TYPE_VAULT_LENS,
      hoverParent,
      targetEl,
      linktext,
      sourcePath: "",
    });
  });
}

export function revealInFileExplorer(app: App, item: TFile | TFolder): void {
  const leaves = app.workspace.getLeavesOfType("file-explorer");
  if (leaves.length === 0) return;
  const explorerView = leaves[0].view as unknown as {
    revealInFolder?: (target: TFile | TFolder) => void;
  };
  if (typeof explorerView.revealInFolder === "function") {
    explorerView.revealInFolder(item);
    app.workspace.revealLeaf(leaves[0]);
  }
}

export function showInSystemExplorer(app: App, path: string): void {
  const extendedApp = app as unknown as {
    showInFolder?: (filePath: string) => void;
  };
  if (typeof extendedApp.showInFolder === "function") {
    extendedApp.showInFolder(path);
  }
}

export function showFileContextMenu(
  app: App,
  event: MouseEvent,
  file: TFile
): void {
  event.preventDefault();
  const menu = new Menu();
  menu.addItem((item) =>
    item
      .setTitle("打开文件")
      .setIcon("file-text")
      .onClick(() => openFileOrHeading(app, file, undefined, false))
  );
  menu.addItem((item) =>
    item
      .setTitle("在新标签页打开")
      .setIcon("file-plus")
      .onClick(() => openFileOrHeading(app, file, undefined, true))
  );
  menu.addSeparator();
  menu.addItem((item) =>
    item
      .setTitle("在文件树中定位")
      .setIcon("folder-search")
      .onClick(() => revealInFileExplorer(app, file))
  );
  menu.addItem((item) =>
    item
      .setTitle("在系统资源管理器中显示")
      .setIcon("external-link")
      .onClick(() => showInSystemExplorer(app, file.path))
  );
  menu.showAtMouseEvent(event);
}

export function showFolderContextMenu(
  app: App,
  event: MouseEvent,
  folder: TFolder,
  isPinned: boolean,
  onDrillDown: (folderPath: string) => void,
  onTogglePin: (folderPath: string) => void,
  onCreateNewNote: (folderPath: string) => void
): void {
  event.preventDefault();
  const menu = new Menu();
  menu.addItem((item) =>
    item
      .setTitle("钻入此目录")
      .setIcon("folder-open")
      .onClick(() => onDrillDown(folder.path))
  );
  menu.addItem((item) =>
    item
      .setTitle("在此目录新建笔记")
      .setIcon("file-plus-2")
      .onClick(() => onCreateNewNote(folder.path))
  );
  menu.addItem((item) =>
    item
      .setTitle(isPinned ? "取消固定到常用专题" : "固定到常用专题")
      .setIcon("pin")
      .onClick(() => onTogglePin(folder.path))
  );
  menu.addSeparator();
  menu.addItem((item) =>
    item
      .setTitle("在文件树中定位")
      .setIcon("folder-search")
      .onClick(() => revealInFileExplorer(app, folder))
  );
  menu.addItem((item) =>
    item
      .setTitle("在系统资源管理器中显示")
      .setIcon("external-link")
      .onClick(() => showInSystemExplorer(app, folder.path))
  );
  menu.showAtMouseEvent(event);
}

export interface VisibleHeadingsResult {
  items: Array<{ heading: HeadingItem; matched: boolean }>;
  totalMatchingDepth: number;
  hiddenCount: number;
}

export function getVisibleHeadings(
  file: FilteredFileNode,
  outlineDepth: OutlineDepth,
  maxHeadings: number,
  expandAll: boolean
): VisibleHeadingsResult {
  const matchedSet = new Set<number>(file.matchedHeadingLines);
  const effectiveDepth = outlineDepth === 0 ? 2 : outlineDepth;

  const filtered: Array<{ heading: HeadingItem; matched: boolean }> = [];
  for (const h of file.headings) {
    const matched = matchedSet.has(h.line);
    if (matched || (outlineDepth > 0 && h.level <= effectiveDepth)) {
      filtered.push({ heading: h, matched });
    } else if (
      outlineDepth === 0 &&
      file.matchedHeadingLines.length === 0 &&
      h.level <= 2
    ) {
      filtered.push({ heading: h, matched: false });
    }
  }

  const totalMatchingDepth = filtered.length;
  if (expandAll || totalMatchingDepth <= maxHeadings) {
    return {
      items: filtered,
      totalMatchingDepth,
      hiddenCount: 0,
    };
  }

  return {
    items: filtered.slice(0, maxHeadings),
    totalMatchingDepth,
    hiddenCount: totalMatchingDepth - maxHeadings,
  };
}

export function formatRelativeMtime(mtime: number): string {
  const diffMs = Date.now() - mtime;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  const d = new Date(mtime);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
