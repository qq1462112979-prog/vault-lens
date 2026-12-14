import { Plugin, TFolder, WorkspaceLeaf } from "obsidian";
import { FocusBridge } from "./core/focus-bridge";
import { FolderFocusController } from "./focus/folder-focus-controller";
import { getParentPath } from "./focus/path-utils";
import { DEFAULT_FOLDER_FOCUS_SETTINGS } from "./focus/types";
import {
  DEFAULT_SETTINGS,
  DEFAULT_VIEW_STATE,
  VaultLensPersistedData,
  VaultLensSettings,
  VaultLensViewState,
} from "./types";
import { VaultLensSettingTab } from "./settings";
import { ContentMapView } from "./view/content-map-view";
import { NewFolderModal } from "./view/new-folder-modal";
import { VIEW_TYPE_VAULT_LENS } from "./view/ui-helpers";

export default class VaultLensPlugin extends Plugin {
  public settings: VaultLensSettings = {
    ...DEFAULT_SETTINGS,
    folderFocus: { ...DEFAULT_FOLDER_FOCUS_SETTINGS },
  };
  public viewState: VaultLensViewState = { ...DEFAULT_VIEW_STATE };

  public focusBridge = new FocusBridge();
  public folderFocus!: FolderFocusController;

  public async onload(): Promise<void> {
    await this.loadPersistedData();

    // 轻度耦合：FolderFocusController 仅通过 FocusBridge 与内容地图通信
    this.folderFocus = new FolderFocusController(this.app, this.focusBridge, {
      getSettings: () => this.settings.folderFocus,
      isMouseSideButtonEnabled: () => this.settings.enableMouseSideButtonUp,
      onOpenContentMap: (folderPath) => {
        void this.activateView(folderPath);
      },
      onRequestCreateFolder: (folderPath) => {
        new NewFolderModal(this.app, folderPath, (result) => {
          if (result.enterAfterCreate) {
            this.folderFocus.navigateTo(result.folderPath);
          }
        }).open();
      },
    });
    this.folderFocus.start();

    this.registerView(
      VIEW_TYPE_VAULT_LENS,
      (leaf: WorkspaceLeaf) => new ContentMapView(leaf, this)
    );

    this.registerHoverLinkSource(VIEW_TYPE_VAULT_LENS, {
      display: "Vault-Lens",
      defaultMod: true,
    });

    this.addRibbonIcon("layout-grid", "打开 Vault-Lens 内容地图", () => {
      void this.activateView();
    });

    this.registerContentMapCommands();
    this.registerFolderFocusCommands();

    // 原生文件树文件夹右键菜单：打开内容地图
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof TFolder) {
          menu.addItem((item) => {
            item
              .setTitle("在 Vault-Lens 中打开此目录")
              .setIcon("layout-grid")
              .onClick(() => {
                void this.activateView(file.path);
              });
          });
        }
      })
    );

    this.addSettingTab(new VaultLensSettingTab(this.app, this));
  }

  public onunload(): void {
    this.folderFocus?.stop();
    this.focusBridge.clear();
  }

  private registerContentMapCommands(): void {
    this.addCommand({
      id: "open-vault-lens",
      name: "打开 Vault-Lens 内容地图",
      callback: () => {
        void this.activateView();
      },
    });

    this.addCommand({
      id: "open-current-folder-in-vault-lens",
      name: "在 Vault-Lens 中打开当前笔记所在目录",
      callback: () => {
        const activeFile = this.app.workspace.getActiveFile();
        const folderPath = activeFile?.parent?.path ?? "";
        void this.activateView(folderPath);
      },
    });

    this.addCommand({
      id: "focus-vault-lens-search",
      name: "打开 Vault-Lens 并聚焦搜索框",
      callback: async () => {
        const view = await this.activateView();
        view?.focusSearchInput();
      },
    });
  }

  private registerFolderFocusCommands(): void {
    this.addCommand({
      id: "focus-active-file-folder",
      name: "文件树聚焦：聚焦到当前笔记所在文件夹",
      checkCallback: (checking) => {
        if (!this.folderFocus.isRunning()) return false;
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) return false;
        const parentPath = getParentPath(activeFile.path);
        if (!parentPath) return false;
        if (!checking) {
          this.folderFocus.navigateTo(parentPath);
        }
        return true;
      },
    });

    this.addCommand({
      id: "unfocus-folder",
      name: "文件树聚焦：退出聚焦（返回根目录）",
      checkCallback: (checking) => {
        if (!this.folderFocus.isRunning()) return false;
        if (!this.folderFocus.getCurrentFocusPath()) return false;
        if (!checking) {
          this.folderFocus.navigateTo("");
        }
        return true;
      },
    });

    this.addCommand({
      id: "navigate-parent-folder",
      name: "文件树聚焦：返回上一级文件夹",
      checkCallback: (checking) => {
        if (!this.folderFocus.isRunning()) return false;
        if (!this.folderFocus.getCurrentFocusPath()) return false;
        if (!checking) {
          this.folderFocus.goUp();
        }
        return true;
      },
    });

    this.addCommand({
      id: "navigate-back",
      name: "文件树导航：后退",
      checkCallback: (checking) => {
        if (!this.folderFocus.isRunning() || !this.folderFocus.canBack) {
          return false;
        }
        if (!checking) {
          this.folderFocus.goBack();
        }
        return true;
      },
    });

    this.addCommand({
      id: "navigate-forward",
      name: "文件树导航：前进",
      checkCallback: (checking) => {
        if (!this.folderFocus.isRunning() || !this.folderFocus.canForward) {
          return false;
        }
        if (!checking) {
          this.folderFocus.goForward();
        }
        return true;
      },
    });

    this.addCommand({
      id: "open-current-scope-in-mindmap",
      name: "在 MindMap Lens 独立导图视图中打开当前地图范围",
      callback: async () => {
        const view = await this.activateView();
        if (view) {
          await view.openInMindMap();
        }
      },
    });
  }

  public async activateView(
    targetFolderPath?: string
  ): Promise<ContentMapView | null> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_VAULT_LENS)[0];

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({
        type: VIEW_TYPE_VAULT_LENS,
        active: true,
      });
    }

    workspace.revealLeaf(leaf);

    const view = leaf.view;
    if (view instanceof ContentMapView) {
      if (targetFolderPath !== undefined) {
        view.focusFolder(targetFolderPath);
      }
      return view;
    }
    return null;
  }

  public refreshOpenViews(): void {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_VAULT_LENS);
    for (const leaf of leaves) {
      if (leaf.view instanceof ContentMapView) {
        leaf.view.rebuildAndRender();
      }
    }
  }

  public notifySyncModeChanged(): void {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_VAULT_LENS);
    for (const leaf of leaves) {
      if (leaf.view instanceof ContentMapView) {
        leaf.view.handleSyncModeChanged();
      }
    }
  }

  private async loadPersistedData(): Promise<void> {
    const raw = (await this.loadData()) as Partial<VaultLensPersistedData> | null;
    const legacySyncWithExplorer = (
      raw?.viewState as { syncWithExplorer?: boolean } | undefined
    )?.syncWithExplorer;

    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(raw?.settings ?? {}),
      enabledFileKinds: {
        ...DEFAULT_SETTINGS.enabledFileKinds,
        ...(raw?.settings?.enabledFileKinds ?? {}),
      },
      folderFocus: {
        ...DEFAULT_FOLDER_FOCUS_SETTINGS,
        ...(raw?.settings?.folderFocus ?? {}),
        syncWithContentMap:
          raw?.settings?.folderFocus?.syncWithContentMap ??
          legacySyncWithExplorer ??
          DEFAULT_FOLDER_FOCUS_SETTINGS.syncWithContentMap,
      },
    };

    this.viewState = {
      ...DEFAULT_VIEW_STATE,
      ...(raw?.viewState ?? {}),
      cardDensity:
        raw?.viewState?.cardDensity ?? this.settings.cardDensity,
      enabledKinds: {
        ...this.settings.enabledFileKinds,
        ...(raw?.viewState?.enabledKinds ?? {}),
      },
      expandedDrawerFolders: Array.isArray(raw?.viewState?.expandedDrawerFolders)
        ? raw.viewState.expandedDrawerFolders
        : [],
      expandedFolderCards: Array.isArray(raw?.viewState?.expandedFolderCards)
        ? raw.viewState.expandedFolderCards
        : [],
      expandedFileOutlines: Array.isArray(raw?.viewState?.expandedFileOutlines)
        ? raw.viewState.expandedFileOutlines
        : [],
      collapsedCardPaths: Array.isArray(raw?.viewState?.collapsedCardPaths)
        ? raw.viewState.collapsedCardPaths
        : [],
      pinnedFolders: Array.isArray(raw?.viewState?.pinnedFolders)
        ? raw.viewState.pinnedFolders
        : [],
    };
  }

  public async savePersistedData(): Promise<void> {
    const payload: VaultLensPersistedData = {
      settings: this.settings,
      viewState: this.viewState,
    };
    await this.saveData(payload);
  }
}
