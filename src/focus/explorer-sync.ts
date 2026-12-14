export interface ExplorerFileItemLike {
  el?: HTMLElement;
  selfEl?: HTMLElement;
  titleEl?: HTMLElement;
  childrenEl?: HTMLElement;
  collapsed?: boolean;
  setCollapsed?: (collapsed: boolean, animated?: boolean) => void;
}

interface InfinityScrollLike {
  onResize?: () => void;
  invalidateAll?: () => void;
  compute?: (forceFullPass?: boolean) => void;
  computeSync?: () => void;
  updateVirtualDisplay?: () => void;
}

export interface FileExplorerViewLike {
  containerEl: HTMLElement;
  fileItems?: Record<string, ExplorerFileItemLike>;
  tree?: { infinityScroll?: InfinityScrollLike };
  dom?: { infinityScroll?: InfinityScrollLike };
}

export function resetChildrenAnimationStyles(childrenEl?: HTMLElement): void {
  if (!childrenEl) return;
  const { style } = childrenEl;
  if (style.display === "none") style.display = "";
  if (style.overflowY === "clip" || style.overflowY === "hidden") {
    style.overflowY = "";
  }
  if (style.height) style.height = "";
  if (style.minHeight === "0px") style.minHeight = "";
  if (style.paddingTop) style.paddingTop = "";
  if (style.paddingBottom) style.paddingBottom = "";
  if (style.marginTop) style.marginTop = "";
  if (style.marginBottom) style.marginBottom = "";
}

export function flushRunningAnimations(el?: HTMLElement): boolean {
  if (!el || typeof el.getAnimations !== "function") return false;
  const animations = el.getAnimations();
  if (!animations || animations.length === 0) return false;

  let flushed = false;
  for (const anim of animations) {
    if (anim.playState === "finished" || anim.playState === "idle") continue;
    flushed = true;
    try {
      anim.finish();
    } catch {
      try {
        anim.cancel();
      } catch {
        // 忽略动画取消异常
      }
    }
  }
  return flushed;
}

export function ensureFolderItemExpanded(
  item?: ExplorerFileItemLike
): boolean {
  if (!item) return false;
  let repaired = false;

  if (typeof item.setCollapsed === "function") {
    if (item.collapsed) {
      item.setCollapsed(false, false);
      repaired = true;
    }
  } else if (item.collapsed) {
    item.collapsed = false;
    repaired = true;
  }

  if (item.el?.classList.contains("is-collapsed")) {
    item.el.classList.remove("is-collapsed");
    repaired = true;
  }

  const childrenEl = item.childrenEl;
  if (childrenEl) {
    if (flushRunningAnimations(childrenEl)) {
      repaired = true;
    }
    const hadHiddenOrClippedStyle =
      childrenEl.style.display === "none" ||
      childrenEl.style.overflowY === "clip" ||
      childrenEl.style.overflowY === "hidden" ||
      childrenEl.style.height !== "" ||
      childrenEl.style.minHeight === "0px";
    resetChildrenAnimationStyles(childrenEl);
    if (hadHiddenOrClippedStyle) {
      repaired = true;
    }
    if (item.el && childrenEl.parentNode !== item.el) {
      item.el.appendChild(childrenEl);
      repaired = true;
    }
  }

  return repaired;
}

export function shouldProtectExpandedFolder(
  item: ExplorerFileItemLike | undefined,
  role: "ancestor" | "focused",
  hideFocusedFolderHeader: boolean,
  inNavigationGuardWindow: boolean
): boolean {
  if (!item) return false;
  if (role === "ancestor") return true;
  if (!item.collapsed) return true;
  if (hideFocusedFolderHeader) return true;
  if (inNavigationGuardWindow) return true;
  return false;
}

function getInfinityScrollController(
  view?: FileExplorerViewLike
): InfinityScrollLike | null {
  if (!view) return null;
  return view.tree?.infinityScroll ?? view.dom?.infinityScroll ?? null;
}

export function syncExplorerVirtualScroll(
  view?: FileExplorerViewLike,
  forceFullPass = false
): boolean {
  const infinityScroll = getInfinityScrollController(view);
  if (!infinityScroll) return false;
  infinityScroll.onResize?.();
  infinityScroll.invalidateAll?.();
  if (typeof infinityScroll.compute === "function") {
    infinityScroll.compute(forceFullPass);
  } else if (typeof infinityScroll.computeSync === "function") {
    infinityScroll.computeSync();
  } else {
    infinityScroll.updateVirtualDisplay?.();
  }
  return true;
}

