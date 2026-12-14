import { setIcon } from "obsidian";
import type {
  CardDensity,
  OutlineDepth,
  PropertyOptionGroup,
  SupportedFileKind,
  TagCountItem,
  VaultLensViewState,
  ViewMode,
} from "../types";
import { FILE_KIND_LABELS } from "../types";
import { createClickable } from "./ui-helpers";

export interface ToolbarCallbacks {
  onToggleDrawer: () => void;
  onNavigateFolder: (folderPath: string) => void;
  onTogglePinCurrent: () => void;
  onViewModeChange: (mode: ViewMode) => void;
  onOutlineDepthChange: (depth: OutlineDepth) => void;
  onDensityChange: (density: CardDensity) => void;
  onQueryChange: (query: string) => void;
  onToggleFileKind: (kind: SupportedFileKind) => void;
  onTagChange: (tag: string) => void;
  onPropertyFilterChange: (key: string, value: string) => void;
  onResetFilters: () => void;
  onCreateNewNote: () => void;
  onRefresh: () => void;
}

const TOOLBAR_KINDS: SupportedFileKind[] = ["markdown", "canvas", "sheet", "pdf"];

export class ToolbarController {
  private callbacks: ToolbarCallbacks;
  private drawerBtnEl: HTMLDivElement;
  private breadcrumbRowEl: HTMLElement;
  private searchInputEl: HTMLInputElement;
  private searchClearBtnEl: HTMLDivElement;
  private filterTriggerBtnEl: HTMLDivElement;
  private filterBadgeEl: HTMLElement;
  private popoverEl: HTMLElement;
  private modeGroupEl: HTMLElement;
  private depthSelectEl: HTMLSelectElement;
  private activeChipsEl: HTMLElement;
  private pinnedBarEl: HTMLElement;

  private isComposing = false;
  private popoverOpen = false;
  private boundOutsideClick: (e: MouseEvent) => void;

  constructor(containerEl: HTMLElement, callbacks: ToolbarCallbacks) {
    this.callbacks = callbacks;

    const headerEl = containerEl.createDiv({ cls: "vl-header" });
    const barEl = headerEl.createDiv({ cls: "vl-command-bar" });

    // 左侧：抽屉开关（仅独立模式显示） + 面包屑/当前目录 + 收藏星标
    const leftGroup = barEl.createDiv({ cls: "vl-cmd-left" });
    this.drawerBtnEl = createClickable(
      leftGroup,
      {
        cls: "vl-icon-btn vl-drawer-toggle-btn",
        ariaLabel: "切换专题快选抽屉",
        title: "专题快选抽屉",
      },
      () => this.callbacks.onToggleDrawer()
    );
    setIcon(this.drawerBtnEl, "panel-left");

    this.breadcrumbRowEl = leftGroup.createDiv({ cls: "vl-breadcrumbs" });

    // 中部：统一搜索胶囊 + 筛选 Popover
    const centerGroup = barEl.createDiv({ cls: "vl-cmd-center" });
    const searchWrap = centerGroup.createDiv({ cls: "vl-search-wrap" });

    const searchIcon = searchWrap.createSpan({ cls: "vl-search-icon" });
    setIcon(searchIcon, "search");

    this.searchInputEl = searchWrap.createEl("input", {
      cls: "vl-search-input",
      type: "text",
      attr: { placeholder: "搜目录、笔记、标题或拼音首字母..." },
    });

    this.searchClearBtnEl = createClickable(
      searchWrap,
      {
        cls: "vl-search-clear vl-hidden",
        ariaLabel: "清空搜索",
        title: "清空搜索",
      },
      () => this.clearSearch()
    );
    setIcon(this.searchClearBtnEl, "x");

    const filterAnchor = centerGroup.createDiv({ cls: "vl-filter-anchor" });
    this.filterTriggerBtnEl = createClickable(
      filterAnchor,
      {
        cls: "vl-filter-trigger",
        title: "筛选文件类型、标签、YAML 属性与卡片密度",
      },
      (e) => {
        e.stopPropagation();
        this.setPopoverOpen(!this.popoverOpen);
      }
    );
    const filterIcon = this.filterTriggerBtnEl.createSpan({
      cls: "vl-btn-icon-sm",
    });
    setIcon(filterIcon, "sliders-horizontal");
    this.filterTriggerBtnEl.createSpan({ text: "筛选" });
    this.filterBadgeEl = this.filterTriggerBtnEl.createSpan({
      cls: "vl-filter-count-dot vl-hidden",
    });

    this.popoverEl = filterAnchor.createDiv({
      cls: "vl-filter-popover vl-hidden",
    });
    this.popoverEl.addEventListener("click", (e) => e.stopPropagation());

    // 右侧：视图模式 + 大纲深度 + 新建笔记
    const rightGroup = barEl.createDiv({ cls: "vl-cmd-right" });
    this.modeGroupEl = rightGroup.createDiv({ cls: "vl-segmented" });

    this.depthSelectEl = rightGroup.createEl("select", {
      cls: "vl-select vl-depth-select",
      attr: { title: "大纲展开深度" },
    });
    const depthOptions: Array<{ value: OutlineDepth; label: string }> = [
      { value: 0, label: "大纲: 关" },
      { value: 1, label: "H1" },
      { value: 2, label: "H1-H2" },
      { value: 3, label: "H1-H3" },
    ];
    for (const opt of depthOptions) {
      this.depthSelectEl.createEl("option", {
        value: String(opt.value),
        text: opt.label,
      });
    }
    this.depthSelectEl.addEventListener("change", () => {
      this.callbacks.onOutlineDepthChange(
        Number(this.depthSelectEl.value) as OutlineDepth
      );
    });

    const newNoteBtn = createClickable(
      rightGroup,
      { cls: "vl-new-note-btn", title: "在当前目录新建笔记" },
      () => this.callbacks.onCreateNewNote()
    );
    const plusIcon = newNoteBtn.createSpan({ cls: "vl-btn-icon-sm" });
    setIcon(plusIcon, "plus");
    newNoteBtn.createSpan({ text: "新建" });

    this.pinnedBarEl = headerEl.createDiv({ cls: "vl-pinned-strip vl-hidden" });
    this.activeChipsEl = headerEl.createDiv({
      cls: "vl-active-filters vl-hidden",
    });

    this.searchInputEl.addEventListener("compositionstart", () => {
      this.isComposing = true;
    });
    this.searchInputEl.addEventListener("compositionend", () => {
      this.isComposing = false;
      this.handleSearchInput();
    });
    this.searchInputEl.addEventListener("input", () => {
      if (this.isComposing) return;
      this.handleSearchInput();
    });
    this.searchInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.searchInputEl.value) {
        this.clearSearch();
      }
    });

    this.boundOutsideClick = (e: MouseEvent) => {
      if (!this.popoverOpen) return;
      if (!filterAnchor.contains(e.target as Node)) {
        this.setPopoverOpen(false);
      }
    };
    document.addEventListener("click", this.boundOutsideClick);
  }

  public destroy(): void {
    document.removeEventListener("click", this.boundOutsideClick);
  }

  private setPopoverOpen(open: boolean): void {
    this.popoverOpen = open;
    this.popoverEl.toggleClass("vl-hidden", !open);
    this.filterTriggerBtnEl.toggleClass("is-open", open);
  }

  private handleSearchInput(): void {
    const val = this.searchInputEl.value;
    this.searchClearBtnEl.toggleClass("vl-hidden", val.length === 0);
    this.callbacks.onQueryChange(val);
  }

  public clearSearch(): void {
    this.searchInputEl.value = "";
    this.searchClearBtnEl.addClass("vl-hidden");
    this.callbacks.onQueryChange("");
    this.searchInputEl.focus();
  }

  public focusSearch(): void {
    this.searchInputEl.focus();
    this.searchInputEl.select();
  }

  public update(params: {
    breadcrumbs: Array<{ name: string; path: string }>;
    state: VaultLensViewState;
    effectiveMode: "folder-cards" | "note-outline";
    syncedWithExplorer: boolean;
    availableTags: TagCountItem[];
    availableProperties: PropertyOptionGroup[];
  }): void {
    const {
      breadcrumbs,
      state,
      effectiveMode,
      syncedWithExplorer,
      availableTags,
      availableProperties,
    } = params;

    this.drawerBtnEl.toggleClass("vl-hidden", syncedWithExplorer);
    this.drawerBtnEl.toggleClass(
      "is-active",
      !syncedWithExplorer && state.drawerOpen
    );
    this.renderBreadcrumbs(breadcrumbs, state, syncedWithExplorer);
    this.renderModeButtons(state.viewMode, effectiveMode);
    this.depthSelectEl.value = String(state.outlineDepth);

    const activeFilterCount = this.countActiveFilters(state);
    this.filterTriggerBtnEl.toggleClass("has-active", activeFilterCount > 0);
    this.filterBadgeEl.toggleClass("vl-hidden", activeFilterCount === 0);
    this.filterBadgeEl.setText(String(activeFilterCount));

    this.renderFilterPopover(state, availableTags, availableProperties);
    this.renderActiveChips(state);
    this.renderPinnedStrip(state);
  }

  private countActiveFilters(state: VaultLensViewState): number {
    let count = 0;
    if (state.selectedTag) count++;
    if (state.selectedPropertyKey) count++;
    const disabledCore = TOOLBAR_KINDS.some((k) => !state.enabledKinds[k]);
    if (disabledCore) count++;
    return count;
  }

  private renderBreadcrumbs(
    breadcrumbs: Array<{ name: string; path: string }>,
    state: VaultLensViewState,
    delegatedToExplorer: boolean
  ): void {
    this.breadcrumbRowEl.empty();

    if (delegatedToExplorer) {
      // 联动状态下：面包屑路径链交由左侧 Folder Focus 接管，此处仅极简呈现当前目录名与收藏星标
      const current = breadcrumbs[breadcrumbs.length - 1];
      const labelEl = this.breadcrumbRowEl.createDiv({
        cls: "vl-synced-folder-label",
        attr: { title: current.path || "全库根目录（由左侧文件树接管面包屑导航）" },
      });
      if (!current.path) {
        const homeIcon = labelEl.createSpan({ cls: "vl-crumb-home-icon" });
        setIcon(homeIcon, "home");
      }
      labelEl.createSpan({ text: current.name });
    } else {
      breadcrumbs.forEach((crumb, idx) => {
        if (idx > 0) {
          this.breadcrumbRowEl.createSpan({ cls: "vl-crumb-sep", text: "›" });
        }
        const isCurrent = idx === breadcrumbs.length - 1;
        const btn = createClickable(
          this.breadcrumbRowEl,
          {
            cls: `vl-crumb-btn ${isCurrent ? "is-current" : ""}`,
            title: crumb.path || "全库根目录",
            disabled: isCurrent,
          },
          isCurrent ? undefined : () => this.callbacks.onNavigateFolder(crumb.path)
        );
        if (idx === 0) {
          const homeIcon = btn.createSpan({ cls: "vl-crumb-home-icon" });
          setIcon(homeIcon, "home");
        }
        btn.createSpan({ text: crumb.name });
      });
    }

    if (state.focusedFolderPath) {
      const isPinned = state.pinnedFolders.includes(state.focusedFolderPath);
      const pinBtn = createClickable(
        this.breadcrumbRowEl,
        {
          cls: `vl-icon-btn vl-star-pin-btn ${isPinned ? "is-pinned" : ""}`,
          ariaLabel: isPinned ? "取消收藏此专题" : "收藏此专题到快捷栏",
          title: isPinned ? "取消收藏此专题" : "收藏此专题到快捷栏",
        },
        () => this.callbacks.onTogglePinCurrent()
      );
      setIcon(pinBtn, "star");
    }
  }

  private renderModeButtons(
    selectedMode: ViewMode,
    effectiveMode: "folder-cards" | "note-outline"
  ): void {
    this.modeGroupEl.empty();
    const modes: Array<{ mode: ViewMode; label: string; title: string }> = [
      {
        mode: "auto",
        label: "自动",
        title: `自动切换（当前：${effectiveMode === "folder-cards" ? "目录" : "大纲"}）`,
      },
      { mode: "folder-cards", label: "目录", title: "按子目录分卡片鸟瞰" },
      { mode: "note-outline", label: "大纲", title: "按笔记展开标题大纲卡片" },
    ];

    for (const m of modes) {
      createClickable(
        this.modeGroupEl,
        {
          cls: `vl-seg-btn ${selectedMode === m.mode ? "is-active" : ""}`,
          text: m.label,
          title: m.title,
        },
        () => this.callbacks.onViewModeChange(m.mode)
      );
    }
  }

  private renderFilterPopover(
    state: VaultLensViewState,
    availableTags: TagCountItem[],
    availableProperties: PropertyOptionGroup[]
  ): void {
    this.popoverEl.empty();

    // 1. 文件类型
    const kindSec = this.popoverEl.createDiv({ cls: "vl-pop-section" });
    kindSec.createDiv({ cls: "vl-pop-label", text: "文件类型" });
    const kindRow = kindSec.createDiv({ cls: "vl-pop-chips" });
    for (const kind of TOOLBAR_KINDS) {
      const active = state.enabledKinds[kind];
      createClickable(
        kindRow,
        {
          cls: `vl-pop-chip ${active ? "is-active" : ""}`,
          text: FILE_KIND_LABELS[kind],
        },
        () => this.callbacks.onToggleFileKind(kind)
      );
    }

    // 2. 标签筛选
    const tagSec = this.popoverEl.createDiv({ cls: "vl-pop-section" });
    tagSec.createDiv({ cls: "vl-pop-label", text: "标签筛选" });
    const tagSelect = tagSec.createEl("select", { cls: "vl-pop-select" });
    tagSelect.createEl("option", {
      value: "",
      text: availableTags.length > 0 ? `全部标签 (${availableTags.length})` : "当前范围无标签",
    });
    for (const item of availableTags) {
      tagSelect.createEl("option", {
        value: item.tag,
        text: `#${item.tag} (${item.count})`,
      });
    }
    tagSelect.value = state.selectedTag;
    tagSelect.addEventListener("change", () => {
      this.callbacks.onTagChange(tagSelect.value);
    });

    // 3. YAML 属性筛选
    const propSec = this.popoverEl.createDiv({ cls: "vl-pop-section" });
    propSec.createDiv({ cls: "vl-pop-label", text: "YAML 属性筛选" });
    const propGrid = propSec.createDiv({ cls: "vl-pop-prop-row" });

    const keySelect = propGrid.createEl("select", { cls: "vl-pop-select" });
    keySelect.createEl("option", {
      value: "",
      text:
        availableProperties.length > 0
          ? `选择属性 (${availableProperties.length})`
          : "当前范围无属性",
    });
    for (const group of availableProperties) {
      keySelect.createEl("option", {
        value: group.key,
        text: `${group.key} (${group.totalCount})`,
      });
    }
    keySelect.value = state.selectedPropertyKey;
    keySelect.addEventListener("change", () => {
      this.callbacks.onPropertyFilterChange(keySelect.value, "");
    });

    const selectedGroup = availableProperties.find(
      (g) => g.key === state.selectedPropertyKey
    );
    const valSelect = propGrid.createEl("select", { cls: "vl-pop-select" });
    valSelect.disabled = !selectedGroup;
    valSelect.createEl("option", {
      value: "",
      text: selectedGroup ? "任意属性值" : "先选属性",
    });
    if (selectedGroup) {
      for (const v of selectedGroup.values) {
        valSelect.createEl("option", {
          value: v.value,
          text: `${v.value} (${v.count})`,
        });
      }
      valSelect.value = state.selectedPropertyValue;
    }
    valSelect.addEventListener("change", () => {
      this.callbacks.onPropertyFilterChange(
        state.selectedPropertyKey,
        valSelect.value
      );
    });

    // 4. 卡片布局密度
    const densitySec = this.popoverEl.createDiv({ cls: "vl-pop-section" });
    densitySec.createDiv({ cls: "vl-pop-label", text: "卡片列宽密度" });
    const densityRow = densitySec.createDiv({ cls: "vl-segmented vl-pop-seg" });
    const densities: Array<{ val: CardDensity; label: string }> = [
      { val: "compact", label: "紧凑" },
      { val: "normal", label: "标准" },
      { val: "wide", label: "宽屏" },
    ];
    for (const d of densities) {
      createClickable(
        densityRow,
        {
          cls: `vl-seg-btn ${state.cardDensity === d.val ? "is-active" : ""}`,
          text: d.label,
        },
        () => this.callbacks.onDensityChange(d.val)
      );
    }

    // 5. 底部操作条
    const footEl = this.popoverEl.createDiv({ cls: "vl-pop-footer" });
    createClickable(
      footEl,
      { cls: "vl-pop-link-btn", text: "重置筛选" },
      () => this.callbacks.onResetFilters()
    );
    createClickable(
      footEl,
      { cls: "vl-pop-link-btn", text: "刷新全库索引" },
      () => {
        this.callbacks.onRefresh();
        this.setPopoverOpen(false);
      }
    );
  }

  private renderActiveChips(state: VaultLensViewState): void {
    this.activeChipsEl.empty();
    const chips: Array<{ label: string; onClear: () => void }> = [];

    if (state.selectedTag) {
      chips.push({
        label: `#${state.selectedTag}`,
        onClear: () => this.callbacks.onTagChange(""),
      });
    }

    if (state.selectedPropertyKey) {
      const label = state.selectedPropertyValue
        ? `${state.selectedPropertyKey}: ${state.selectedPropertyValue}`
        : `含属性: ${state.selectedPropertyKey}`;
      chips.push({
        label,
        onClear: () => this.callbacks.onPropertyFilterChange("", ""),
      });
    }

    const disabledKinds = TOOLBAR_KINDS.filter((k) => !state.enabledKinds[k]);
    if (disabledKinds.length > 0) {
      const activeNames = TOOLBAR_KINDS.filter((k) => state.enabledKinds[k])
        .map((k) => FILE_KIND_LABELS[k])
        .join(" / ");
      chips.push({
        label: `类型: ${activeNames || "无"}`,
        onClear: () => this.callbacks.onResetFilters(),
      });
    }

    if (chips.length === 0) {
      this.activeChipsEl.addClass("vl-hidden");
      return;
    }

    this.activeChipsEl.removeClass("vl-hidden");
    for (const c of chips) {
      const pill = createClickable(
        this.activeChipsEl,
        { cls: "vl-active-chip" },
        c.onClear
      );
      pill.createSpan({ text: c.label });
      const xEl = pill.createSpan({ cls: "vl-chip-x" });
      setIcon(xEl, "x");
    }

    if (chips.length > 1) {
      createClickable(
        this.activeChipsEl,
        { cls: "vl-clear-all-link", text: "清空全部" },
        () => this.callbacks.onResetFilters()
      );
    }
  }

  private renderPinnedStrip(state: VaultLensViewState): void {
    this.pinnedBarEl.empty();
    if (state.drawerOpen || state.pinnedFolders.length === 0) {
      this.pinnedBarEl.addClass("vl-hidden");
      return;
    }

    this.pinnedBarEl.removeClass("vl-hidden");
    const pinIcon = this.pinnedBarEl.createSpan({ cls: "vl-pinned-strip-icon" });
    setIcon(pinIcon, "pin");

    state.pinnedFolders.forEach((folderPath, idx) => {
      if (idx > 0) {
        this.pinnedBarEl.createSpan({ cls: "vl-pinned-dot", text: "·" });
      }
      const name = folderPath.split("/").pop() || folderPath;
      createClickable(
        this.pinnedBarEl,
        {
          cls: `vl-pinned-ghost-link ${
            folderPath === state.focusedFolderPath ? "is-active" : ""
          }`,
          text: name,
          title: folderPath,
        },
        () => this.callbacks.onNavigateFolder(folderPath)
      );
    });
  }
}
