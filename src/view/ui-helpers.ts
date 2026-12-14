import { App, HoverParent, Menu, Notice, TFile, TFolder, setIcon } from "obsidian";
import type {
  FileNode,
  FilteredFileNode,
  FilteredFolderNode,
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

export function copyToClipboard(text: string, noticeMessage: string): void {
  if (!navigator.clipboard?.writeText) {
    new Notice("当前环境不支持剪贴板写入");
    return;
  }
  void navigator.clipboard
    .writeText(text)
    .then(() => {
      new Notice(noticeMessage);
    })
    .catch(() => {
      new Notice("复制失败，请检查剪贴板权限");
    });
}

export function formatWikilink(file: TFile): string {
  const target = file.extension === "md" ? file.basename : file.name;
  return `[[${target}]]`;
}

export function buildFolderTreeMarkdown(
  folder: FilteredFolderNode,
  depth = 0
): string {
  const indent = "  ".repeat(depth);
  const lines: string[] = [`${indent}- **${folder.name}**`];
  const childIndent = "  ".repeat(depth + 1);

  for (const file of folder.directFiles) {
    lines.push(`${childIndent}- ${formatWikilink(file.file)}`);
  }

  for (const sub of folder.subfolders) {
    lines.push(buildFolderTreeMarkdown(sub, depth + 1));
  }

  return lines.join("\n");
}

export function buildFileTooltip(file: FileNode): string {
  const lines: string[] = [file.path];
  if (file.frontmatterBadges.length > 0) {
    const propsText = file.frontmatterBadges
      .slice(0, 4)
      .map((b) => `${b.key}: ${b.value}`)
      .join(" · ");
    lines.push(`属性：${propsText}`);
  }
  if (file.tags.length > 0) {
    const shown = file.tags
      .slice(0, 6)
      .map((t) => `#${t}`)
      .join(" ");
    const extra = file.tags.length > 6 ? ` +${file.tags.length - 6}` : "";
    lines.push(`标签：${shown}${extra}`);
  }
  const metaParts = [`更新于 ${formatRelativeMtime(file.mtime)}`];
  if (file.headings.length > 0) {
    metaParts.push(`${file.headings.length} 个标题`);
  }
  lines.push(metaParts.join(" · "));
  return lines.join("\n");
}

export function showFileContextMenu(
  app: App,
  event: MouseEvent,
  file: TFile,
  onDelete?: (file: TFile) => void
): void {
  event.preventDefault();
  event.stopPropagation();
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
      .setTitle("复制 Wikilink")
      .setIcon("link")
      .onClick(() => {
        const link = formatWikilink(file);
        copyToClipboard(link, `已复制 ${link}`);
      })
  );
  menu.addItem((item) =>
    item
      .setTitle("复制相对路径")
      .setIcon("copy")
      .onClick(() => copyToClipboard(file.path, "已复制文件相对路径"))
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
  if (onDelete) {
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("删除文件")
        .setIcon("trash-2")
        .setWarning(true)
        .onClick(() => onDelete(file))
    );
  }
  menu.showAtMouseEvent(event);
}

export function showFolderContextMenu(
  app: App,
  event: MouseEvent,
  folderNode: FilteredFolderNode,
  isPinned: boolean,
  onDrillDown: (folderPath: string) => void,
  onTogglePin: (folderPath: string) => void,
  onCreateNewNote: (folderPath: string) => void,
  onCreateNewFolder: (folderPath: string) => void,
  onDelete?: (folder: TFolder) => void,
  onOpenInMindMap?: (folderNode: FilteredFolderNode) => void
): void {
  event.preventDefault();
  event.stopPropagation();
  const folder = folderNode.folder;
  const menu = new Menu();
  menu.addItem((item) =>
    item
      .setTitle("钻入此目录")
      .setIcon("folder-open")
      .onClick(() => onDrillDown(folder.path))
  );
  if (onOpenInMindMap) {
    menu.addItem((item) =>
      item
        .setTitle("在导图视图中打开")
        .setIcon("git-fork")
        .onClick(() => onOpenInMindMap(folderNode))
    );
  }
  menu.addItem((item) =>
    item
      .setTitle("在此目录新建笔记")
      .setIcon("file-plus-2")
      .onClick(() => onCreateNewNote(folder.path))
  );
  menu.addItem((item) =>
    item
      .setTitle("在此目录新建子文件夹")
      .setIcon("folder-plus")
      .onClick(() => onCreateNewFolder(folder.path))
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
      .setTitle("复制目录路径")
      .setIcon("copy")
      .onClick(() => copyToClipboard(folder.path, "已复制目录路径"))
  );
  menu.addItem((item) =>
    item
      .setTitle("复制目录结构 (Markdown)")
      .setIcon("list-tree")
      .onClick(() => {
        const md = buildFolderTreeMarkdown(folderNode);
        copyToClipboard(
          md,
          `已复制目录结构（${folderNode.totalFileCount} 份文件）`
        );
      })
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
  if (onDelete && folder.path) {
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("删除目录")
        .setIcon("trash-2")
        .setWarning(true)
        .onClick(() => onDelete(folder))
    );
  }
  menu.showAtMouseEvent(event);
}

export function showCanvasContextMenu(
  event: MouseEvent,
  options: {
    hasCards: boolean;
    allCollapsed: boolean;
    onCreateNewNote: () => void;
    onCreateNewFolder: () => void;
    onToggleCollapseAll: () => void;
    onOpenInMindMap?: () => void;
  }
): void {
  event.preventDefault();
  const menu = new Menu();
  menu.addItem((item) =>
    item
      .setTitle("在当前目录新建笔记")
      .setIcon("file-plus-2")
      .onClick(() => options.onCreateNewNote())
  );
  menu.addItem((item) =>
    item
      .setTitle("在当前目录新建文件夹")
      .setIcon("folder-plus")
      .onClick(() => options.onCreateNewFolder())
  );
  if (options.onOpenInMindMap) {
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("在导图视图中打开当前范围")
        .setIcon("git-fork")
        .onClick(() => options.onOpenInMindMap?.())
    );
  }
  if (options.hasCards) {
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle(options.allCollapsed ? "展开当前全部卡片" : "折叠当前全部卡片")
        .setIcon(options.allCollapsed ? "chevrons-up-down" : "chevrons-down-up")
        .onClick(() => options.onToggleCollapseAll())
    );
  }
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
