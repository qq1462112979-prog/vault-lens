import { App, HoverParent, TFile, TFolder, setIcon } from "obsidian";
import type {
  FilteredFileNode,
  FilteredFolderNode,
  VaultLensSettings,
  VaultLensViewState,
} from "../types";
import { FILE_KIND_LABELS } from "../types";
import {
  MasonryItem,
  computeMasonryColumnCount,
  renderMasonryColumns,
} from "./masonry-layout";
import {
  bindHoverPreview,
  buildFileTooltip,
  createClickable,
  getVisibleHeadings,
  openFileOrHeading,
  setFileKindIcon,
  showFileContextMenu,
  showFolderContextMenu,
} from "./ui-helpers";

export interface FolderCardRenderContext {
  app: App;
  hoverParent: HoverParent;
  settings: VaultLensSettings;
  state: VaultLensViewState;
  hasActiveSearch: boolean;
  containerWidth: number;
  onDrillDown: (folderPath: string) => void;
  onTogglePinFolder: (folderPath: string) => void;
  onCreateNewNote: (folderPath: string) => void;
  onCreateNewFolder: (folderPath: string) => void;
  onDeleteFile: (file: TFile) => void;
  onDeleteFolder: (folder: TFolder) => void;
  onOpenFolderInMindMap: (folderNode: FilteredFolderNode) => void;
  onToggleFolderCardExpand: (folderPath: string) => void;
  onToggleCardCollapse: (
    cardPath: string,
    cardEl: HTMLElement,
    btnEl: HTMLElement
  ) => void;
  onToggleFileOutline: (filePath: string) => void;
  onTogglePinnedStrip: () => void;
}

export function renderFolderCardsView(
  containerEl: HTMLElement,
  focusedFolder: FilteredFolderNode,
  ctx: FolderCardRenderContext
): void {
  if (focusedFolder.directFiles.length > 0) {
    renderDirectFilesBanner(containerEl, focusedFolder.directFiles, ctx);
  }

  if (focusedFolder.subfolders.length === 0) {
    if (focusedFolder.directFiles.length === 0) {
      renderEmptyState(containerEl, ctx.hasActiveSearch);
    }
    return;
  }

  const masonryItems: MasonryItem<FilteredFolderNode>[] =
    focusedFolder.subfolders.map((sub) => ({
      data: sub,
      weight: estimateFolderCardWeight(sub, ctx),
    }));

  const colCount = computeMasonryColumnCount(
    ctx.containerWidth,
    ctx.state.cardDensity,
    masonryItems.length
  );

  renderMasonryColumns(
    containerEl,
    masonryItems,
    colCount,
    ctx.state.cardDensity,
    (colEl, sub, idx) => renderSingleFolderCard(colEl, sub, ctx, idx)
  );
}

function estimateFolderCardWeight(
  folder: FilteredFolderNode,
  ctx: FolderCardRenderContext
): number {
  if (ctx.state.collapsedCardPaths.includes(folder.path)) {
    return 1.3;
  }
  const isExpanded =
    ctx.hasActiveSearch || ctx.state.expandedFolderCards.includes(folder.path);
  const limit = ctx.settings.maxItemsPerFolderCard;

  let weight = 3;
  if (folder.directFiles.length > 0) {
    const shownFiles = isExpanded
      ? folder.directFiles
      : folder.directFiles.slice(0, limit);
    weight += shownFiles.length * 1.15;

    for (const file of shownFiles) {
      const outlineOpen =
        file.headings.length > 0 &&
        (ctx.state.expandedFileOutlines.includes(file.path) ||
          (ctx.hasActiveSearch && file.matchedHeadingLines.length > 0));
      if (outlineOpen) {
        const res = getVisibleHeadings(
          file,
          ctx.state.outlineDepth,
          Math.min(ctx.settings.maxHeadingsPerNoteCard, 12),
          ctx.hasActiveSearch && file.matchedHeadingLines.length > 0
        );
        weight += res.items.length * 0.85 + 1.2;
      }
    }

    if (folder.subfolders.length > 0) {
      weight += 2;
    }
  } else if (folder.subfolders.length > 0) {
    const groups = Math.min(folder.subfolders.length, 6);
    weight += groups * 2.1;
  }

  return weight;
}

function renderDirectFilesBanner(
  containerEl: HTMLElement,
  directFiles: FilteredFileNode[],
  ctx: FolderCardRenderContext
): void {
  const isHighlightMode =
    ctx.hasActiveSearch && ctx.state.filterMatchMode === "highlight";
  const matchedDirectCount = isHighlightMode
    ? directFiles.filter((f) => f.isFilterMatch).length
    : 0;
  const bannerEl = containerEl.createDiv({
    cls: `vl-direct-banner ${
      isHighlightMode
        ? matchedDirectCount > 0
          ? "vl-is-match"
          : "vl-is-dimmed"
        : ""
    }`,
  });

  const headerEl = bannerEl.createDiv({ cls: "vl-direct-banner-head" });
  const labelEl = headerEl.createDiv({ cls: "vl-direct-banner-label" });
  const labelIcon = labelEl.createSpan({ cls: "vl-direct-banner-icon" });
  setIcon(labelIcon, "files");
  labelEl.createSpan({ text: "当前目录文件" });
  labelEl.createSpan({
    cls: `vl-direct-banner-count ${
      isHighlightMode && matchedDirectCount > 0 ? "vl-count-hit" : ""
    }`,
    text:
      isHighlightMode && matchedDirectCount > 0
        ? `${matchedDirectCount}/${directFiles.length}`
        : String(directFiles.length),
  });

  const collapsed = ctx.state.pinnedStripCollapsed;
  const canToggle = directFiles.length > 4;
  if (canToggle) {
    const hiddenMatched =
      isHighlightMode && collapsed
        ? directFiles.slice(4).filter((f) => f.isFilterMatch).length
        : 0;
    createClickable(
      headerEl,
      {
        cls: `vl-direct-banner-meta ${
          hiddenMatched > 0 ? "has-hidden-matches" : ""
        }`,
        text: collapsed
          ? hiddenMatched > 0
            ? `展开全部 (${directFiles.length}，含 ${hiddenMatched} 项命中) ▾`
            : `展开全部 (${directFiles.length}) ▾`
          : `收起 ▴`,
      },
      () => ctx.onTogglePinnedStrip()
    );
  }

  const gridEl = bannerEl.createDiv({ cls: "vl-direct-banner-grid" });
  const shown = collapsed ? directFiles.slice(0, 4) : directFiles;

  for (const file of shown) {
    const matchCls = isHighlightMode
      ? file.isFilterMatch
        ? "vl-is-match"
        : "vl-is-dimmed"
      : "";
    const itemBtn = createClickable(
      gridEl,
      {
        cls: `vl-direct-item ${file.isEntryNote ? "is-entry" : ""} ${matchCls}`,
        title: buildFileTooltip(file),
      },
      (e) =>
        openFileOrHeading(ctx.app, file.file, undefined, e.ctrlKey || e.metaKey)
    );
    const iconEl = itemBtn.createSpan({ cls: "vl-file-icon" });
    setFileKindIcon(iconEl, file.kind, file.isEntryNote);
    itemBtn.createSpan({ cls: "vl-direct-item-name", text: file.displayName });

    if (file.isEntryNote) {
      itemBtn.createSpan({ cls: "vl-soft-tag vl-soft-tag-entry", text: "入口" });
    } else if (file.kind !== "markdown") {
      itemBtn.createSpan({
        cls: `vl-type-text vl-type-${file.kind}`,
        text: FILE_KIND_LABELS[file.kind],
      });
    }

    bindHoverPreview(ctx.app, ctx.hoverParent, itemBtn, file.file);
    itemBtn.addEventListener("contextmenu", (e) =>
      showFileContextMenu(ctx.app, e, file.file, ctx.onDeleteFile)
    );
  }
}

function renderSingleFolderCard(
  colEl: HTMLElement,
  folder: FilteredFolderNode,
  ctx: FolderCardRenderContext,
  index: number
): void {
  const isPinned = ctx.state.pinnedFolders.includes(folder.path);
  const isCollapsed = ctx.state.collapsedCardPaths.includes(folder.path);
  const isHighlightMode =
    ctx.hasActiveSearch && ctx.state.filterMatchMode === "highlight";
  const cardMatchCls = isHighlightMode
    ? folder.hasFilterMatch
      ? "vl-is-match"
      : "vl-is-dimmed"
    : "";
  const cardEl = colEl.createDiv({
    cls: `vl-card vl-folder-card ${
      isPinned ? "is-pinned-card" : ""
    } ${isCollapsed ? "is-collapsed" : ""} ${cardMatchCls}`,
    attr: { "data-vl-card-path": folder.path },
  });
  cardEl.style.setProperty("--vl-stagger-idx", String(Math.min(index, 7)));

  const headEl = cardEl.createDiv({ cls: "vl-folder-head" });
  const titleBtn = createClickable(
    headEl,
    { cls: "vl-folder-title-btn", title: `钻入：${folder.path}` },
    () => ctx.onDrillDown(folder.path)
  );
  const folderIcon = titleBtn.createSpan({ cls: "vl-folder-head-icon" });
  setIcon(folderIcon, "folder");
  titleBtn.createSpan({
    cls: `vl-folder-title ${folder.matchedFolderName ? "vl-match-highlight" : ""}`,
    text: folder.name,
  });
  const countHasHit = isHighlightMode && folder.matchedFileCount > 0;
  titleBtn.createSpan({
    cls: `vl-folder-count ${countHasHit ? "vl-count-hit" : ""}`,
    text: countHasHit
      ? `${folder.matchedFileCount}/${folder.totalFileCount}`
      : String(folder.totalFileCount),
    attr: {
      title: countHasHit
        ? `命中 ${folder.matchedFileCount} / 共 ${folder.totalFileCount} 份文件，${folder.totalSubfolderCount} 个子目录`
        : `共 ${folder.totalFileCount} 份文件，${folder.totalSubfolderCount} 个子目录`,
    },
  });

  const actionsEl = headEl.createDiv({ cls: "vl-card-actions" });

  const addBtn = createClickable(
    actionsEl,
    {
      cls: "vl-mini-icon-btn",
      ariaLabel: "在此目录新建笔记",
      title: "在此目录新建笔记",
    },
    (e) => {
      e.stopPropagation();
      ctx.onCreateNewNote(folder.path);
    }
  );
  setIcon(addBtn, "plus");

  const pinBtn = createClickable(
    actionsEl,
    {
      cls: `vl-mini-icon-btn vl-card-pin-btn ${isPinned ? "is-pinned" : ""}`,
      ariaLabel: isPinned ? "取消收藏" : "收藏此专题",
      title: isPinned ? "取消收藏" : "收藏此专题",
    },
    (e) => {
      e.stopPropagation();
      ctx.onTogglePinFolder(folder.path);
    }
  );
  setIcon(pinBtn, "star");

  const collapseBtn = createClickable(
    actionsEl,
    {
      cls: "vl-mini-icon-btn vl-card-collapse-btn",
      ariaLabel: isCollapsed ? "展开此卡片" : "折叠此卡片",
      title: isCollapsed ? "展开此卡片" : "折叠此卡片",
    },
    (e) => {
      e.stopPropagation();
      ctx.onToggleCardCollapse(folder.path, cardEl, collapseBtn);
    }
  );
  setIcon(collapseBtn, "chevron-down");

  headEl.addEventListener("contextmenu", (e) =>
    showFolderContextMenu(
      ctx.app,
      e,
      folder,
      isPinned,
      ctx.onDrillDown,
      ctx.onTogglePinFolder,
      ctx.onCreateNewNote,
      ctx.onCreateNewFolder,
      ctx.onDeleteFolder,
      ctx.onOpenFolderInMindMap
    )
  );

  const collapsibleEl = cardEl.createDiv({ cls: "vl-card-collapsible" });
  const collapsibleInnerEl = collapsibleEl.createDiv({
    cls: "vl-card-collapsible-inner",
  });

  const bodyEl = collapsibleInnerEl.createDiv({ cls: "vl-folder-body" });

  const autoExpandByFilter = ctx.hasActiveSearch && !isHighlightMode;
  const isExpanded =
    autoExpandByFilter || ctx.state.expandedFolderCards.includes(folder.path);
  const limit = ctx.settings.maxItemsPerFolderCard;
  const visibleFiles = isExpanded
    ? folder.directFiles
    : folder.directFiles.slice(0, limit);
  const hiddenCount = folder.directFiles.length - visibleFiles.length;
  const hiddenMatchedCount =
    isHighlightMode && hiddenCount > 0
      ? folder.directFiles.slice(limit).filter((f) => f.isFilterMatch).length
      : 0;

  if (visibleFiles.length > 0) {
    const fileListEl = bodyEl.createDiv({ cls: "vl-file-list" });
    for (const file of visibleFiles) {
      renderFolderCardFileItem(fileListEl, file, ctx);
    }

    if (
      hiddenCount > 0 ||
      (isExpanded && folder.directFiles.length > limit && !autoExpandByFilter)
    ) {
      createClickable(
        bodyEl,
        {
          cls: `vl-more-link-btn ${
            hiddenMatchedCount > 0 ? "has-hidden-matches" : ""
          }`,
          text:
            hiddenCount > 0
              ? hiddenMatchedCount > 0
                ? `展开其余 ${hiddenCount} 项（含 ${hiddenMatchedCount} 项命中）▾`
                : `展开其余 ${hiddenCount} 项 ▾`
              : `收起列表 ▴`,
        },
        () => ctx.onToggleFolderCardExpand(folder.path)
      );
    }
  } else if (folder.subfolders.length > 0) {
    renderNestedSubfolderPreview(bodyEl, folder.subfolders, ctx);
  } else {
    bodyEl.createDiv({ cls: "vl-muted-hint", text: "此目录下暂无匹配文件" });
  }

  if (folder.directFiles.length > 0 && folder.subfolders.length > 0) {
    const footerEl = collapsibleInnerEl.createDiv({
      cls: "vl-subfolder-footer",
    });
    const subLabel = footerEl.createDiv({ cls: "vl-subfolder-label" });
    subLabel.setText(`子目录 · ${folder.subfolders.length}`);
    const listWrap = footerEl.createDiv({ cls: "vl-subfolder-list" });
    for (const nested of folder.subfolders) {
      const nestedMatchCls = isHighlightMode
        ? nested.hasFilterMatch
          ? "vl-is-match"
          : "vl-is-dimmed"
        : "";
      const nestedHasHit = isHighlightMode && nested.matchedFileCount > 0;
      const pill = createClickable(
        listWrap,
        {
          cls: `vl-ghost-pill ${nestedMatchCls}`,
          title: `钻入：${nested.path}`,
        },
        () => ctx.onDrillDown(nested.path)
      );
      const subIcon = pill.createSpan({ cls: "vl-pill-folder-icon" });
      setIcon(subIcon, "folder");
      pill.createSpan({ cls: "vl-pill-name", text: nested.name });
      pill.createSpan({
        cls: `vl-pill-count ${nestedHasHit ? "vl-count-hit" : ""}`,
        text: nestedHasHit
          ? `${nested.matchedFileCount}/${nested.totalFileCount}`
          : String(nested.totalFileCount),
      });
      const chevron = pill.createSpan({ cls: "vl-pill-chevron" });
      setIcon(chevron, "chevron-right");

      pill.addEventListener("contextmenu", (e) =>
        showFolderContextMenu(
          ctx.app,
          e,
          nested,
          ctx.state.pinnedFolders.includes(nested.path),
          ctx.onDrillDown,
          ctx.onTogglePinFolder,
          ctx.onCreateNewNote,
          ctx.onCreateNewFolder,
          ctx.onDeleteFolder,
          ctx.onOpenFolderInMindMap
        )
      );
    }
  }
}

function renderFolderCardFileItem(
  listEl: HTMLElement,
  file: FilteredFileNode,
  ctx: FolderCardRenderContext
): void {
  const isHighlightMode =
    ctx.hasActiveSearch && ctx.state.filterMatchMode === "highlight";
  const hasHeadings = file.headings.length > 0;
  const userExpanded = ctx.state.expandedFileOutlines.includes(file.path);
  const autoExpandedBySearch =
    ctx.hasActiveSearch && file.matchedHeadingLines.length > 0;
  const showOutline = hasHeadings && (userExpanded || autoExpandedBySearch);
  const matchCls = isHighlightMode
    ? file.isFilterMatch
      ? "vl-is-match"
      : "vl-is-dimmed"
    : "";

  const itemWrap = listEl.createDiv({
    cls: `vl-file-block ${showOutline ? "is-expanded-well" : ""} ${matchCls}`,
  });

  const rowEl = itemWrap.createDiv({
    cls: `vl-file-row ${file.isEntryNote ? "is-entry-highlight" : ""}`,
  });

  const fileBtn = createClickable(
    rowEl,
    { cls: "vl-file-link-btn", title: buildFileTooltip(file) },
    (e) =>
      openFileOrHeading(ctx.app, file.file, undefined, e.ctrlKey || e.metaKey)
  );

  if (file.isEntryNote || file.kind !== "markdown") {
    const iconEl = fileBtn.createSpan({ cls: "vl-file-icon" });
    setFileKindIcon(iconEl, file.kind, file.isEntryNote);
  }

  fileBtn.createSpan({
    cls: "vl-file-name",
    text: file.displayName,
  });

  bindHoverPreview(ctx.app, ctx.hoverParent, fileBtn, file.file);

  const rowRight = rowEl.createDiv({ cls: "vl-file-row-right" });

  if (file.kind !== "markdown") {
    rowRight.createSpan({
      cls: `vl-type-text vl-type-${file.kind}`,
      text: FILE_KIND_LABELS[file.kind],
    });
  } else if (hasHeadings) {
    createClickable(
      rowRight,
      {
        cls: `vl-inline-outline-trigger ${showOutline ? "is-open" : ""}`,
        text: showOutline ? "收起" : "大纲",
        title: showOutline
          ? "收起内嵌大纲"
          : `展开内嵌大纲 (${file.headings.length} 个标题)`,
      },
      (e) => {
        e.stopPropagation();
        ctx.onToggleFileOutline(file.path);
      }
    );
  }

  rowEl.addEventListener("contextmenu", (e) =>
    showFileContextMenu(ctx.app, e, file.file, ctx.onDeleteFile)
  );

  if (showOutline) {
    const outlineRes = getVisibleHeadings(
      file,
      ctx.state.outlineDepth,
      Math.min(ctx.settings.maxHeadingsPerNoteCard, 12),
      autoExpandedBySearch
    );
    if (outlineRes.items.length > 0) {
      const outlineEl = itemWrap.createDiv({ cls: "vl-inline-outline" });
      for (const entry of outlineRes.items) {
        const hBtn = createClickable(
          outlineEl,
          {
            cls: `vl-inline-heading vl-h-level-${Math.min(entry.heading.level, 3)} ${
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
        hBtn.createSpan({ cls: "vl-heading-text", text: entry.heading.heading });
      }
      if (outlineRes.hiddenCount > 0) {
        outlineEl.createDiv({
          cls: "vl-outline-more-hint",
          text: `其余 ${outlineRes.hiddenCount} 个标题…`,
        });
      }
    }
  }
}

function renderNestedSubfolderPreview(
  bodyEl: HTMLElement,
  subfolders: FilteredFolderNode[],
  ctx: FolderCardRenderContext
): void {
  const isHighlightMode =
    ctx.hasActiveSearch && ctx.state.filterMatchMode === "highlight";
  const autoExpandByFilter = ctx.hasActiveSearch && !isHighlightMode;
  const listEl = bodyEl.createDiv({ cls: "vl-nested-list" });
  const maxGroups = Math.max(4, Math.min(ctx.settings.maxItemsPerFolderCard, 8));
  const shown = autoExpandByFilter ? subfolders : subfolders.slice(0, maxGroups);

  for (const sub of shown) {
    const rowMatchCls = isHighlightMode
      ? sub.hasFilterMatch
        ? "vl-is-match"
        : "vl-is-dimmed"
      : "";
    const subHasHit = isHighlightMode && sub.matchedFileCount > 0;
    const groupEl = listEl.createDiv({ cls: `vl-nested-row ${rowMatchCls}` });
    const subBtn = createClickable(
      groupEl,
      { cls: "vl-nested-head-btn", title: `钻入：${sub.path}` },
      () => ctx.onDrillDown(sub.path)
    );
    const icon = subBtn.createSpan({ cls: "vl-nested-icon" });
    setIcon(icon, "folder");
    subBtn.createSpan({
      cls: `vl-nested-name ${sub.matchedFolderName ? "vl-match-highlight" : ""}`,
      text: sub.name,
    });
    subBtn.createSpan({
      cls: `vl-folder-count ${subHasHit ? "vl-count-hit" : ""}`,
      text: subHasHit
        ? `${sub.matchedFileCount}/${sub.totalFileCount}`
        : String(sub.totalFileCount),
    });

    subBtn.addEventListener("contextmenu", (e) =>
      showFolderContextMenu(
        ctx.app,
        e,
        sub,
        ctx.state.pinnedFolders.includes(sub.path),
        ctx.onDrillDown,
        ctx.onTogglePinFolder,
        ctx.onCreateNewNote,
        ctx.onCreateNewFolder,
        ctx.onDeleteFolder,
        ctx.onOpenFolderInMindMap
      )
    );

    const previewFiles = sub.directFiles.slice(0, 2);
    if (previewFiles.length > 0) {
      const previewEl = groupEl.createDiv({ cls: "vl-nested-files" });
      for (const file of previewFiles) {
        const fileMatchCls = isHighlightMode
          ? file.isFilterMatch
            ? "vl-is-match"
            : "vl-is-dimmed"
          : "";
        const fBtn = createClickable(
          previewEl,
          {
            cls: `vl-nested-file-link ${fileMatchCls}`,
            text: file.displayName,
            title: buildFileTooltip(file),
          },
          (e) =>
            openFileOrHeading(
              ctx.app,
              file.file,
              undefined,
              e.ctrlKey || e.metaKey
            )
        );
        bindHoverPreview(ctx.app, ctx.hoverParent, fBtn, file.file);
        fBtn.addEventListener("contextmenu", (e) =>
          showFileContextMenu(ctx.app, e, file.file, ctx.onDeleteFile)
        );
      }
    }
  }

  if (!autoExpandByFilter && subfolders.length > maxGroups) {
    const hiddenSubMatches = isHighlightMode
      ? subfolders
          .slice(maxGroups)
          .reduce((acc, s) => acc + s.matchedFileCount, 0)
      : 0;
    bodyEl.createDiv({
      cls: `vl-muted-hint ${hiddenSubMatches > 0 ? "has-hidden-matches" : ""}`,
      text:
        hiddenSubMatches > 0
          ? `还有 ${subfolders.length - maxGroups} 个子目录（含 ${hiddenSubMatches} 项命中），点击标题钻入`
          : `还有 ${subfolders.length - maxGroups} 个子目录，点击标题钻入`,
    });
  }
}

export function renderEmptyState(
  containerEl: HTMLElement,
  hasActiveSearch: boolean
): void {
  const emptyEl = containerEl.createDiv({ cls: "vl-empty-state" });
  const icon = emptyEl.createDiv({ cls: "vl-empty-icon" });
  setIcon(icon, hasActiveSearch ? "search-x" : "folder-open");
  emptyEl.createDiv({
    cls: "vl-empty-title",
    text: hasActiveSearch ? "未找到匹配的目录、笔记或标题" : "当前目录暂无可展示内容",
  });
  emptyEl.createDiv({
    cls: "vl-empty-desc",
    text: hasActiveSearch
      ? "可尝试清空搜索词、调整筛选条件，或返回上一级目录。"
      : "可以在设置中检查排除目录与启用文件类型配置。",
  });
}
