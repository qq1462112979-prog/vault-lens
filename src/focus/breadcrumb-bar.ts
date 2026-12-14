import { setIcon } from "obsidian";
import { buildBreadcrumbSegments } from "./path-utils";

const BREADCRUMB_CLASS = "vl-ffe-breadcrumb-bar";

export interface BreadcrumbCallbacks {
  onNavigate: (path: string) => void;
  onBack: () => void;
  onForward: () => void;
  onUp: () => void;
  onResetRoot: () => void;
  onOpenContentMap: (path: string) => void;
}

export interface BreadcrumbRenderState {
  currentPath: string;
  vaultName: string;
  canBack: boolean;
  canForward: boolean;
  alwaysShow: boolean;
  childCount?: number;
}

export class ExplorerBreadcrumbBar {
  private containerEl: HTMLElement;
  private callbacks: BreadcrumbCallbacks;
  private barEl: HTMLElement | null = null;

  constructor(explorerContainerEl: HTMLElement, callbacks: BreadcrumbCallbacks) {
    this.containerEl = explorerContainerEl;
    this.callbacks = callbacks;
  }

  private ensureMounted(): HTMLElement {
    const existing = this.containerEl.querySelector<HTMLElement>(
      `.${BREADCRUMB_CLASS}`
    );
    if (existing) {
      this.barEl = existing;
      return existing;
    }

    const bar = document.createElement("div");
    bar.className = BREADCRUMB_CLASS;

    const navHeader = this.containerEl.querySelector(".nav-header");
    const filesContainer = this.containerEl.querySelector(".nav-files-container");
    if (navHeader && navHeader.parentElement) {
      navHeader.insertAdjacentElement("afterend", bar);
    } else if (filesContainer && filesContainer.parentElement) {
      filesContainer.insertAdjacentElement("beforebegin", bar);
    } else {
      this.containerEl.prepend(bar);
    }

    this.barEl = bar;
    return bar;
  }

  public render(state: BreadcrumbRenderState): void {
    const isFocused = state.currentPath.length > 0;
    if (!isFocused && !state.alwaysShow) {
      this.hide();
      return;
    }

    const bar = this.ensureMounted();
    bar.style.display = "";
    bar.empty();

    // 第一行：前进/后退/上一级 + 快捷打开内容地图 + 退出聚焦
    const controlsRow = bar.createDiv({ cls: "vl-ffe-controls-row" });
    const leftControls = controlsRow.createDiv({ cls: "vl-ffe-nav-controls" });

    this.createActionIcon(
      leftControls,
      "arrow-left",
      "后退 (Alt+←)",
      !state.canBack,
      () => this.callbacks.onBack()
    );
    this.createActionIcon(
      leftControls,
      "arrow-right",
      "前进 (Alt+→)",
      !state.canForward,
      () => this.callbacks.onForward()
    );
    this.createActionIcon(
      leftControls,
      "arrow-up",
      "返回上一级 (Alt+↑)",
      !isFocused,
      () => this.callbacks.onUp()
    );

    const rightControls = controlsRow.createDiv({
      cls: "vl-ffe-breadcrumb-right",
    });

    if (isFocused && typeof state.childCount === "number") {
      rightControls.createSpan({
        cls: "vl-ffe-count-text",
        text: `${state.childCount} 项`,
        attr: { title: `当前目录包含 ${state.childCount} 个直接条目` },
      });
    }

    // 轻量快捷入口：在右侧 Vault-Lens 内容地图中打开当前聚焦目录
    this.createActionIcon(
      rightControls,
      "layout-grid",
      "在 Vault-Lens 内容地图中打开当前目录",
      false,
      () => this.callbacks.onOpenContentMap(state.currentPath),
      "vl-ffe-open-map-btn"
    );

    if (isFocused) {
      this.createActionIcon(
        rightControls,
        "x",
        "退出文件夹聚焦（返回根目录）",
        false,
        () => this.callbacks.onResetRoot(),
        "vl-ffe-exit-btn"
      );
    }

    // 第二行：横向可滑动路径面包屑
    const trailEl = bar.createDiv({ cls: "vl-ffe-breadcrumb-trail" });
    const segments = buildBreadcrumbSegments(state.currentPath, state.vaultName);

    segments.forEach((seg, index) => {
      const isLast = index === segments.length - 1;
      const isRoot = index === 0;

      if (index > 0) {
        const sep = trailEl.createSpan({
          cls: "vl-ffe-breadcrumb-sep",
          text: "/",
        });
        sep.setAttribute("aria-hidden", "true");
      }

      const segEl = trailEl.createSpan({
        cls: `vl-ffe-breadcrumb-segment${isLast ? " is-current" : ""}`,
        attr: {
          role: isLast ? "text" : "button",
          tabindex: isLast ? "-1" : "0",
          title: isRoot ? `根目录 (${seg.label})` : seg.path,
        },
      });

      if (isRoot) {
        const homeIcon = segEl.createSpan({ cls: "vl-ffe-home-icon" });
        setIcon(homeIcon, "home");
        if (segments.length === 1) {
          segEl.createSpan({ cls: "vl-ffe-segment-label", text: seg.label });
        }
      } else {
        segEl.createSpan({ cls: "vl-ffe-segment-label", text: seg.label });
      }

      if (!isLast) {
        segEl.addEventListener("click", (evt) => {
          evt.stopPropagation();
          this.callbacks.onNavigate(seg.path);
        });
        segEl.addEventListener("keydown", (evt) => {
          if (evt.key === "Enter" || evt.key === " ") {
            evt.preventDefault();
            this.callbacks.onNavigate(seg.path);
          }
        });
      }
    });

    trailEl.addEventListener(
      "wheel",
      (evt) => {
        if (trailEl.scrollWidth <= trailEl.clientWidth) return;
        if (Math.abs(evt.deltaY) > Math.abs(evt.deltaX)) {
          evt.preventDefault();
          trailEl.scrollLeft += evt.deltaY;
        }
      },
      { passive: false }
    );

    window.requestAnimationFrame(() => {
      trailEl.scrollLeft = trailEl.scrollWidth;
    });
  }

  private createActionIcon(
    parent: HTMLElement,
    iconName: string,
    label: string,
    disabled: boolean,
    onClick: () => void,
    extraClass = ""
  ): void {
    const el = parent.createDiv({
      cls: `vl-ffe-icon-btn clickable-icon${disabled ? " is-disabled" : ""}${
        extraClass ? ` ${extraClass}` : ""
      }`,
      attr: {
        role: "button",
        "aria-label": label,
        "aria-disabled": String(disabled),
      },
    });
    setIcon(el, iconName);
    if (!disabled) {
      el.addEventListener("click", (evt) => {
        evt.stopPropagation();
        onClick();
      });
    }
  }

  public hide(): void {
    if (this.barEl) {
      this.barEl.style.display = "none";
    }
  }

  public destroy(): void {
    const existing = this.containerEl.querySelector(`.${BREADCRUMB_CLASS}`);
    if (existing) {
      existing.remove();
    }
    this.barEl = null;
  }
}

