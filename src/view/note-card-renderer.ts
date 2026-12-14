import { App, HoverParent, TFile, setIcon } from "obsidian";
import type {
  FilteredFileNode,
  FilteredFolderNode,
  VaultLensSettings,
  VaultLensViewState,
} from "../types";
import { FILE_KIND_LABELS } from "../types";
import { renderEmptyState } from "./folder-card-renderer";
import {
  MasonryItem,
  computeMasonryColumnCount,
  renderMasonryColumns,
} from "./masonry-layout";
import {
  bindHoverPreview,
  buildFileTooltip,
  createClickable,
  formatRelativeMtime,
  getVisibleHeadings,
  openFileOrHeading,
  setFileKindIcon,
  showFileContextMenu,
} from "./ui-helpers";

export interface NoteCardRenderContext {
  app: App;
  hoverParent: HoverParent;
  settings: VaultLensSettings;
  state: VaultLensViewState;
  hasActiveSearch: boolean;
  containerWidth: number;
  onDrillDown: (folderPath: string) => void;
  onSelectTag: (tag: string) => void;
  onSelectProperty: (key: string, value: string) => void;
  onToggleFileOutline: (filePath: string) => void;
  onToggleCardCollapse: (
    cardPath: string,
    cardEl: HTMLElement,
    btnEl: HTMLElement
  ) => void;
  onCreateNewNote: (folderPath: string) => void;
  onDeleteFile: (file: TFile) => void;
}

interface NoteSection {
  title: string;
  folderPath: string;
  canDrill: boolean;
  files: FilteredFileNode[];
}

export function renderNoteOutlineView(
  containerEl: HTMLElement,
  focusedFolder: FilteredFolderNode,
  ctx: NoteCardRenderContext
): void {
  const heroEl = containerEl.createDiv({ cls: "vl-topic-hero" });
  const heroLeft = heroEl.createDiv({ cls: "vl-topic-hero-left" });
  const titleRow = heroLeft.createDiv({ cls: "vl-topic-hero-title-row" });
  titleRow.createEl("h1", {
    cls: "vl-topic-hero-title",
    text: focusedFolder.name,
  });
  titleRow.createSpan({
    cls: "vl-view-mode-badge",
    text: "笔记大纲",
  });
  const subParts: string[] = [];
  if (focusedFolder.totalSubfolderCount > 0) {
    subParts.push(`${focusedFolder.totalSubfolderCount} 个子专题`);
  }
  subParts.push(`${focusedFolder.totalFileCount} 份文件`);
  heroLeft.createDiv({
    cls: "vl-topic-hero-sub",
    text: subParts.join(" · "),
  });

  if (focusedFolder.subfolders.length === 0) {
    if (focusedFolder.directFiles.length === 0) {
      renderEmptyState(containerEl, ctx.hasActiveSearch);
      return;
    }
    renderNoteMasonryGroup(containerEl, focusedFolder.directFiles, ctx);
    return;
  }

  const sections: NoteSection[] = [];
  if (focusedFolder.directFiles.length > 0) {
    sections.push({
      title: "当前目录直属文件",
      folderPath: focusedFolder.path,
      canDrill: false,
      files: focusedFolder.directFiles,
    });
  }

  collectSubfolderSections(focusedFolder, focusedFolder.path, sections);

  if (sections.length === 0) {
    renderEmptyState(containerEl, ctx.hasActiveSearch);
    return;
  }

  const isHighlightMode =
    ctx.hasActiveSearch && ctx.state.filterMatchMode === "highlight";

  for (const section of sections) {
    const matchedInSection = isHighlightMode
      ? section.files.filter((f) => f.isFilterMatch).length
      : 0;
    const sectionEl = containerEl.createDiv({ cls: "vl-note-section" });
    const headEl = sectionEl.createDiv({
      cls: `vl-note-section-header ${
        isHighlightMode && matchedInSection === 0 ? "vl-is-dimmed" : ""
      }`,
    });

    const leftEl = headEl.createDiv({ cls: "vl-note-section-left" });
    if (section.canDrill) {
      const titleBtn = createClickable(
        leftEl,
        { cls: "vl-section-title-btn", title: `钻入：${section.folderPath}` },
        () => ctx.onDrillDown(section.folderPath)
      );
      titleBtn.createSpan({ text: section.title });
    } else {
      leftEl.createSpan({ cls: "vl-section-title-static", text: section.title });
    }
    const secHasHit = isHighlightMode && matchedInSection > 0;
    leftEl.createSpan({
      cls: `vl-folder-count ${secHasHit ? "vl-count-hit" : ""}`,
      text: secHasHit
        ? `${matchedInSection}/${section.files.length}`
        : String(section.files.length),
    });

    const addBtn = createClickable(
      headEl,
      { cls: "vl-section-add-btn", title: `在 ${section.title} 新建笔记` },
      () => ctx.onCreateNewNote(section.folderPath)
    );
    const plusIcon = addBtn.createSpan({ cls: "vl-btn-icon-sm" });
    setIcon(plusIcon, "plus");

    renderNoteMasonryGroup(sectionEl, section.files, ctx);
  }
}

function renderNoteMasonryGroup(
  parentEl: HTMLElement,
  files: FilteredFileNode[],
  ctx: NoteCardRenderContext
): void {
  const items: MasonryItem<FilteredFileNode>[] = files.map((f) => ({
    data: f,
    weight: estimateNoteCardWeight(f, ctx),
  }));

  const colCount = computeMasonryColumnCount(
    ctx.containerWidth,
    ctx.state.cardDensity,
    items.length
  );

  renderMasonryColumns(
    parentEl,
    items,
    colCount,
    ctx.state.cardDensity,
    (colEl, file, idx) => renderSingleNoteCard(colEl, file, ctx, idx)
  );
}

function estimateNoteCardWeight(
  file: FilteredFileNode,
  ctx: NoteCardRenderContext
): number {
  if (ctx.state.collapsedCardPaths.includes(file.path)) {
    return 1.3;
  }
  let weight = 3.2;
  if (file.frontmatterBadges.length > 0 || file.tags.length > 0) {
    weight += 1.4;
  }
  if (
    file.kind === "markdown" &&
    (ctx.state.outlineDepth > 0 || file.matchedHeadingLines.length > 0)
  ) {
    const expandAll = ctx.state.expandedFileOutlines.includes(file.path);
    const res = getVisibleHeadings(
      file,
      ctx.state.outlineDepth,
      ctx.settings.maxHeadingsPerNoteCard,
      expandAll
    );
    weight += Math.max(1, res.items.length * 0.9);
  } else {
    weight += 1;
  }
  return weight;
}

function collectSubfolderSections(
  parent: FilteredFolderNode,
  rootFocusPath: string,
  out: NoteSection[]
): void {
  for (const sub of parent.subfolders) {
    if (sub.directFiles.length > 0) {
      const relTitle =
        rootFocusPath && sub.path.startsWith(`${rootFocusPath}/`)
          ? sub.path.slice(rootFocusPath.length + 1)
          : sub.path;
      out.push({
        title: relTitle || sub.name,
        folderPath: sub.path,
        canDrill: true,
        files: sub.directFiles,
      });
    }
    if (sub.subfolders.length > 0) {
      collectSubfolderSections(sub, rootFocusPath, out);
    }
  }
}

function renderSingleNoteCard(
  colEl: HTMLElement,
  file: FilteredFileNode,
  ctx: NoteCardRenderContext,
  index: number
): void {
  const isCollapsed = ctx.state.collapsedCardPaths.includes(file.path);
  const isHighlightMode =
    ctx.hasActiveSearch && ctx.state.filterMatchMode === "highlight";
  const matchCls = isHighlightMode
    ? file.isFilterMatch
      ? "vl-is-match"
      : "vl-is-dimmed"
    : "";
  const cardEl = colEl.createDiv({
    cls: `vl-card vl-note-card vl-note-kind-${file.kind} ${
      file.isEntryNote ? "is-entry-card" : ""
    } ${isCollapsed ? "is-collapsed" : ""} ${matchCls}`,
    attr: { "data-vl-card-path": file.path },
  });
  cardEl.style.setProperty("--vl-stagger-idx", String(Math.min(index, 7)));

  const headEl = cardEl.createDiv({ cls: "vl-note-head" });
  const titleBtn = createClickable(
    headEl,
    { cls: "vl-note-title-btn", title: buildFileTooltip(file) },
    (e) =>
      openFileOrHeading(ctx.app, file.file, undefined, e.ctrlKey || e.metaKey)
  );
  const titleIcon = titleBtn.createSpan({ cls: "vl-note-title-icon" });
  setFileKindIcon(titleIcon, file.kind, file.isEntryNote);
  titleBtn.createSpan({ cls: "vl-note-title", text: file.displayName });

  bindHoverPreview(ctx.app, ctx.hoverParent, titleBtn, file.file);

  const headRightEl = headEl.createDiv({ cls: "vl-note-head-right" });
  if (file.kind !== "markdown") {
    headRightEl.createSpan({
      cls: `vl-soft-tag vl-soft-tag-${file.kind}`,
      text: FILE_KIND_LABELS[file.kind],
    });
  } else if (file.isEntryNote) {
    headRightEl.createSpan({
      cls: "vl-soft-tag vl-soft-tag-entry",
      text: "入口",
    });
  }

  const collapseBtn = createClickable(
    headRightEl,
    {
      cls: "vl-mini-icon-btn vl-card-collapse-btn",
      ariaLabel: isCollapsed ? "展开此卡片" : "折叠此卡片",
      title: isCollapsed ? "展开此卡片" : "折叠此卡片",
    },
    (e) => {
      e.stopPropagation();
      ctx.onToggleCardCollapse(file.path, cardEl, collapseBtn);
    }
  );
  setIcon(collapseBtn, "chevron-down");

  cardEl.addEventListener("contextmenu", (e) =>
    showFileContextMenu(ctx.app, e, file.file, ctx.onDeleteFile)
  );

  const collapsibleEl = cardEl.createDiv({ cls: "vl-card-collapsible" });
  const collapsibleInnerEl = collapsibleEl.createDiv({
    cls: "vl-card-collapsible-inner",
  });

  if (file.frontmatterBadges.length > 0 || file.tags.length > 0) {
    const metaEl = collapsibleInnerEl.createDiv({ cls: "vl-note-meta-bar" });

    for (const badge of file.frontmatterBadges.slice(0, 3)) {
      const isSelected =
        ctx.state.selectedPropertyKey === badge.key &&
        ctx.state.selectedPropertyValue === badge.value;
      const propBtn = createClickable(
        metaEl,
        {
          cls: `vl-prop-pill ${isSelected ? "is-selected" : ""}`,
          title: `按 ${badge.key}: ${badge.value} 筛选`,
        },
        (e) => {
          e.stopPropagation();
          if (isSelected) {
            ctx.onSelectProperty("", "");
          } else {
            ctx.onSelectProperty(badge.key, badge.value);
          }
        }
      );
      propBtn.createSpan({ cls: "vl-prop-key", text: `${badge.key}:` });
      propBtn.createSpan({ cls: "vl-prop-val", text: badge.value });
    }

    for (const tag of file.tags.slice(0, 3)) {
      createClickable(
        metaEl,
        {
          cls: `vl-tag-pill ${ctx.state.selectedTag === tag ? "is-selected" : ""}`,
          text: `#${tag}`,
          title: `按 #${tag} 筛选`,
        },
        (e) => {
          e.stopPropagation();
          ctx.onSelectTag(ctx.state.selectedTag === tag ? "" : tag);
        }
      );
    }

    if (file.tags.length > 3) {
      metaEl.createSpan({
        cls: "vl-tag-more",
        text: `+${file.tags.length - 3}`,
      });
    }
  }

  const bodyEl = collapsibleInnerEl.createDiv({ cls: "vl-note-body" });

  if (file.kind !== "markdown") {
    bodyEl.createDiv({
      cls: "vl-muted-hint",
      text: `${FILE_KIND_LABELS[file.kind]} · 更新于 ${formatRelativeMtime(file.mtime)}`,
    });
    return;
  }

  const expandAll = ctx.state.expandedFileOutlines.includes(file.path);
  const showOutline =
    ctx.state.outlineDepth > 0 || file.matchedHeadingLines.length > 0;

  if (!showOutline) {
    bodyEl.createDiv({
      cls: "vl-muted-hint",
      text:
        file.headings.length > 0
          ? `${file.headings.length} 个标题 · 更新于 ${formatRelativeMtime(file.mtime)}`
          : `无章节标题 · 更新于 ${formatRelativeMtime(file.mtime)}`,
    });
    return;
  }

  const outlineRes = getVisibleHeadings(
    file,
    ctx.state.outlineDepth,
    ctx.settings.maxHeadingsPerNoteCard,
    expandAll
  );

  if (outlineRes.items.length === 0) {
    bodyEl.createDiv({
      cls: "vl-muted-hint",
      text:
        file.headings.length > 0
          ? `H1-H${ctx.state.outlineDepth} 下无标题（共 ${file.headings.length} 个深层标题）`
          : `无章节标题 · 更新于 ${formatRelativeMtime(file.mtime)}`,
    });
    return;
  }

  const listEl = bodyEl.createDiv({ cls: "vl-note-outline-list" });
  for (const entry of outlineRes.items) {
    const level = Math.min(Math.max(entry.heading.level, 1), 3);
    const hBtn = createClickable(
      listEl,
      {
        cls: `vl-note-heading vl-h-level-${level} ${
          entry.matched ? "vl-match-highlight" : ""
        }`,
        title: entry.heading.heading,
      },
      (e) =>
        openFileOrHeading(
          ctx.app,
          file.file,
          entry.heading.heading,
          e.ctrlKey || e.metaKey
        )
    );
    hBtn.createSpan({ cls: "vl-heading-bullet" });
    hBtn.createSpan({ cls: "vl-heading-text", text: entry.heading.heading });

    bindHoverPreview(
      ctx.app,
      ctx.hoverParent,
      hBtn,
      file.file,
      entry.heading.heading
    );
  }

  if (
    outlineRes.hiddenCount > 0 ||
    (expandAll &&
      outlineRes.totalMatchingDepth > ctx.settings.maxHeadingsPerNoteCard)
  ) {
    createClickable(
      bodyEl,
      {
        cls: "vl-more-link-btn",
        text:
          outlineRes.hiddenCount > 0
            ? `展开其余 ${outlineRes.hiddenCount} 个标题 ▾`
            : "收起标题列表 ▴",
      },
      () => ctx.onToggleFileOutline(file.path)
    );
  }
}
