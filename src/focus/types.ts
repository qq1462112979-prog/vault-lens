export interface FolderFocusSettings {
  enabled: boolean;
  syncWithContentMap: boolean;
  doubleClickToFocus: boolean;
  ignoreCollapseIconOnDblClick: boolean;
  alwaysShowBreadcrumb: boolean;
  hideFocusedFolderHeader: boolean;
  showToolbarFocusButton: boolean;
  autofocusOnFileOpen: boolean;
  enableKeyboardNavigation: boolean;
  showFileContextMenu: boolean;
  highlightCollapsedActiveAncestor: boolean;
}

export const DEFAULT_FOLDER_FOCUS_SETTINGS: FolderFocusSettings = {
  enabled: true,
  syncWithContentMap: true,
  doubleClickToFocus: true,
  ignoreCollapseIconOnDblClick: true,
  alwaysShowBreadcrumb: true,
  hideFocusedFolderHeader: true,
  showToolbarFocusButton: false,
  autofocusOnFileOpen: false,
  enableKeyboardNavigation: true,
  showFileContextMenu: true,
  highlightCollapsedActiveAncestor: true,
};

export type ItemVisibility = "hidden" | "ancestor" | "focused" | "descendant";

export interface BreadcrumbSegment {
  label: string;
  path: string;
}

