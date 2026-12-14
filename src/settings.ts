import { App, PluginSettingTab, Setting } from "obsidian";
import type VaultLensPlugin from "./main";
import type { CardDensity, OutlineDepth, SortMode, ViewMode } from "./types";
import { normalizeFolderPath } from "./core/sort-utils";

export class VaultLensSettingTab extends PluginSettingTab {
  private plugin: VaultLensPlugin;

  constructor(app: App, plugin: VaultLensPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  public display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Vault-Lens 内容地图设置" });

    // --- 范围与过滤 ---
    containerEl.createEl("h3", { text: "目录范围与入口识别" });

    new Setting(containerEl)
      .setName("排除目录")
      .setDesc("每行填写一个目录路径（如 90 附件与归档），其下所有子目录与文件都会被隐藏。")
      .addTextArea((text) => {
        text
          .setPlaceholder("90 附件与归档\n80 系统与AI配置\n40 参考资料")
          .setValue(this.plugin.settings.excludedFolders.join("\n"))
          .onChange(async (value) => {
            this.plugin.settings.excludedFolders = value
              .split(/\r?\n/)
              .map(normalizeFolderPath)
              .filter(Boolean);
            await this.plugin.savePersistedData();
            this.plugin.refreshOpenViews();
          });
        text.inputEl.rows = 4;
        text.inputEl.style.width = "100%";
      });

    new Setting(containerEl)
      .setName("入口页命名前缀")
      .setDesc(
        "除 index.md、README.md 和与目录同名的笔记外，以这些前缀开头的 Markdown 笔记也会识别为专题入口页并置顶（逗号分隔）。"
      )
      .addText((text) =>
        text
          .setPlaceholder("- , -")
          .setValue(this.plugin.settings.entryPrefixes.join(","))
          .onChange(async (value) => {
            this.plugin.settings.entryPrefixes = value
              .split(",")
              .map((s) => s.replace(/^\n+|\n+$/g, ""))
              .filter((s) => s.length > 0);
            await this.plugin.savePersistedData();
            this.plugin.refreshOpenViews();
          })
      );

    new Setting(containerEl)
      .setName("显示空目录")
      .setDesc("关闭时自动隐藏当前筛选条件下没有任何文件的目录，保持地图清爽。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showEmptyFolders)
          .onChange(async (value) => {
            this.plugin.settings.showEmptyFolders = value;
            await this.plugin.savePersistedData();
            this.plugin.refreshOpenViews();
          })
      );

    new Setting(containerEl)
      .setName("默认包含其他扩展名文件")
      .setDesc("开启后除笔记、画布、表格、PDF 外，也会在地图中展示图片或其他附件文件。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enabledFileKinds.other)
          .onChange(async (value) => {
            this.plugin.settings.enabledFileKinds.other = value;
            this.plugin.viewState.enabledKinds.other = value;
            await this.plugin.savePersistedData();
            this.plugin.refreshOpenViews();
          })
      );

    new Setting(containerEl)
      .setName("鼠标侧键返回上一级目录")
      .setDesc(
        "在左侧文件树（Folder Focus）或 Vault-Lens 内容地图区域按下鼠标后退侧键时，直接返回当前目录的上一级父目录；不影响正文编辑区的原生侧键行为。"
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableMouseSideButtonUp)
          .onChange(async (value) => {
            this.plugin.settings.enableMouseSideButtonUp = value;
            await this.plugin.savePersistedData();
          })
      );

    // --- 视图与卡片布局 ---
    containerEl.createEl("h3", { text: "视图与卡片布局" });

    new Setting(containerEl)
      .setName("默认视图模式")
      .setDesc("“自动”模式下，有子目录显示目录卡片，钻入底层目录自动切换为笔记大纲卡片。")
      .addDropdown((dd) =>
        dd
          .addOption("auto", "自动切换（推荐）")
          .addOption("folder-cards", "目录卡片")
          .addOption("note-outline", "笔记大纲")
          .addOption("mindmap", "导图视图（需 MindMap Lens）")
          .setValue(this.plugin.settings.defaultViewMode)
          .onChange(async (val) => {
            const mode = val as ViewMode;
            this.plugin.settings.defaultViewMode = mode;
            this.plugin.viewState.viewMode = mode;
            await this.plugin.savePersistedData();
            this.plugin.refreshOpenViews();
          })
      );

    new Setting(containerEl)
      .setName("默认大纲展开深度")
      .setDesc("控制笔记大纲卡片和目录卡片单条展开时显示的最高标题层级。")
      .addDropdown((dd) =>
        dd
          .addOption("0", "关闭")
          .addOption("1", "H1")
          .addOption("2", "H1 - H2")
          .addOption("3", "H1 - H3")
          .setValue(String(this.plugin.settings.defaultOutlineDepth))
          .onChange(async (val) => {
            const depth = Number(val) as OutlineDepth;
            this.plugin.settings.defaultOutlineDepth = depth;
            this.plugin.viewState.outlineDepth = depth;
            await this.plugin.savePersistedData();
            this.plugin.refreshOpenViews();
          })
      );

    new Setting(containerEl)
      .setName("卡片列宽密度")
      .setDesc("控制自适应网格中每张卡片的最小宽度。")
      .addDropdown((dd) =>
        dd
          .addOption("compact", "紧凑（单行显示更多卡片）")
          .addOption("normal", "标准")
          .addOption("wide", "宽屏（适合长标题工程笔记）")
          .setValue(this.plugin.settings.cardDensity)
          .onChange(async (val) => {
            const density = val as CardDensity;
            this.plugin.settings.cardDensity = density;
            this.plugin.viewState.cardDensity = density;
            await this.plugin.savePersistedData();
            this.plugin.refreshOpenViews();
          })
      );

    new Setting(containerEl)
      .setName("文件排序方式")
      .setDesc("入口页始终置顶，其余文件按此规则排序。")
      .addDropdown((dd) =>
        dd
          .addOption("name-asc", "名称自然排序（00/01/20 递增）")
          .addOption("mtime-desc", "最近修改时间优先")
          .setValue(this.plugin.settings.sortMode)
          .onChange(async (val) => {
            this.plugin.settings.sortMode = val as SortMode;
            await this.plugin.savePersistedData();
            this.plugin.refreshOpenViews();
          })
      );

    new Setting(containerEl)
      .setName("单张目录卡片默认展示条数")
      .setDesc("超出此数量时自动折叠为“展开其余 +N 项”，防止大目录卡片拉高整行。")
      .addSlider((slider) =>
        slider
          .setLimits(4, 30, 1)
          .setValue(this.plugin.settings.maxItemsPerFolderCard)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.maxItemsPerFolderCard = value;
            await this.plugin.savePersistedData();
            this.plugin.refreshOpenViews();
          })
      );

    new Setting(containerEl)
      .setName("单张笔记卡片最大标题数")
      .setDesc("防止超长笔记一次渲染过多 DOM 节点导致滚动掉帧，超出部分可手动展开。")
      .addSlider((slider) =>
        slider
          .setLimits(6, 50, 2)
          .setValue(this.plugin.settings.maxHeadingsPerNoteCard)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.maxHeadingsPerNoteCard = value;
            await this.plugin.savePersistedData();
            this.plugin.refreshOpenViews();
          })
      );

    new Setting(containerEl)
      .setName("笔记卡片展示的 YAML 属性")
      .setDesc("逗号分隔 Frontmatter 属性名（如 status, type, 状态, 阶段），命中时显示在笔记卡片顶部。")
      .addText((text) =>
        text
          .setPlaceholder("status, type, 状态, 类型")
          .setValue(this.plugin.settings.displayProperties.join(", "))
          .onChange(async (value) => {
            this.plugin.settings.displayProperties = value
              .split(/[,，]/)
              .map((s) => s.trim())
              .filter(Boolean);
            await this.plugin.savePersistedData();
            this.plugin.refreshOpenViews();
          })
      );

    // --- 内置文件树聚焦模块（轻度耦合，可独立开关） ---
    containerEl.createEl("h3", { text: "内置文件树聚焦（Folder Focus）" });

    if (this.plugin.folderFocus.hasLegacyPluginConflict()) {
      const warn = containerEl.createDiv({ cls: "vl-settings-warning" });
      warn.setText(
        "检测到旧版独立插件 Folder Focus Explorer 仍处于启用状态。请先在第三方插件中关闭它，再切换下方开关或重载插件以接管文件树面包屑联动。"
      );
    }

    const ff = this.plugin.settings.folderFocus;
    const applyFocusSettings = async () => {
      await this.plugin.savePersistedData();
      this.plugin.folderFocus.applySettingsChange();
      this.plugin.refreshOpenViews();
    };

    new Setting(containerEl)
      .setName("启用内置文件树聚焦与联动")
      .setDesc(
        "接管原生文件树的双击钻取、面包屑历史与折叠高亮，并支持与 Vault-Lens 内容地图双向同步（关闭后可随时恢复纯原生文件树）。"
      )
      .addToggle((toggle) =>
        toggle.setValue(ff.enabled).onChange(async (value) => {
          ff.enabled = value;
          await applyFocusSettings();
          this.plugin.notifySyncModeChanged();
          this.display();
        })
      );

    if (!ff.enabled) return;

    new Setting(containerEl)
      .setName("与 Vault-Lens 内容地图双向联动")
      .setDesc(
        "开启为联动模式（由左侧文件树接管面包屑钻入导航，并隐藏内容地图中重复的专题快选抽屉）；关闭为独立模式（地图恢复自带面包屑与专题快选抽屉，互不干扰）。"
      )
      .addToggle((toggle) =>
        toggle.setValue(ff.syncWithContentMap).onChange(async (value) => {
          ff.syncWithContentMap = value;
          await this.plugin.savePersistedData();
          this.plugin.notifySyncModeChanged();
        })
      );

    new Setting(containerEl)
      .setName("双击文件夹进入聚焦")
      .setDesc("在原生文件树双击文件夹直接钻入该目录，单击仍保持原生展开/折叠。")
      .addToggle((toggle) =>
        toggle.setValue(ff.doubleClickToFocus).onChange(async (value) => {
          ff.doubleClickToFocus = value;
          await applyFocusSettings();
        })
      );

    new Setting(containerEl)
      .setName("双击折叠箭头时不触发聚焦")
      .setDesc("避免快速点击文件夹左侧折叠三角时误钻入目录。")
      .addToggle((toggle) =>
        toggle
          .setValue(ff.ignoreCollapseIconOnDblClick)
          .onChange(async (value) => {
            ff.ignoreCollapseIconOnDblClick = value;
            await applyFocusSettings();
          })
      );

    new Setting(containerEl)
      .setName("始终显示文件树顶部面包屑栏")
      .setDesc("未聚焦在根目录时也常驻显示面包屑与前进/后退导航栏。")
      .addToggle((toggle) =>
        toggle.setValue(ff.alwaysShowBreadcrumb).onChange(async (value) => {
          ff.alwaysShowBreadcrumb = value;
          await applyFocusSettings();
        })
      );

    new Setting(containerEl)
      .setName("隐藏当前聚焦目录自身标题行")
      .setDesc("开启后聚焦目录内子文件顶格展示，类似 Windows 资源管理器体验。")
      .addToggle((toggle) =>
        toggle.setValue(ff.hideFocusedFolderHeader).onChange(async (value) => {
          ff.hideFocusedFolderHeader = value;
          await applyFocusSettings();
        })
      );

    new Setting(containerEl)
      .setName("在文件树工具栏显示快捷聚焦按钮")
      .setDesc("在原生文件树顶部操作按钮区额外放置一个聚焦/退出按钮。")
      .addToggle((toggle) =>
        toggle.setValue(ff.showToolbarFocusButton).onChange(async (value) => {
          ff.showToolbarFocusButton = value;
          await applyFocusSettings();
        })
      );

    new Setting(containerEl)
      .setName("切换笔记时自动跟随聚焦")
      .setDesc("聚焦状态下打开其他目录的笔记时，自动切换聚焦到该笔记所在目录。")
      .addToggle((toggle) =>
        toggle.setValue(ff.autofocusOnFileOpen).onChange(async (value) => {
          ff.autofocusOnFileOpen = value;
          await applyFocusSettings();
        })
      );

    new Setting(containerEl)
      .setName("启用键盘导航快捷键")
      .setDesc("支持 Alt+← 后退、Alt+→ 前进、Alt+↑ 返回上一级、Esc 退出聚焦。")
      .addToggle((toggle) =>
        toggle.setValue(ff.enableKeyboardNavigation).onChange(async (value) => {
          ff.enableKeyboardNavigation = value;
          await applyFocusSettings();
        })
      );

    new Setting(containerEl)
      .setName("文件右键菜单显示聚焦选项")
      .setDesc("右键任意文件时提供“聚焦到此文件所在文件夹”。")
      .addToggle((toggle) =>
        toggle.setValue(ff.showFileContextMenu).onChange(async (value) => {
          ff.showFileContextMenu = value;
          await applyFocusSettings();
        })
      );

    new Setting(containerEl)
      .setName("折叠态高亮当前笔记的最深可见父目录")
      .setDesc("当活动笔记被折叠隐藏时，高亮其肉眼可见的最深上级目录便于定位。")
      .addToggle((toggle) =>
        toggle
          .setValue(ff.highlightCollapsedActiveAncestor)
          .onChange(async (value) => {
            ff.highlightCollapsedActiveAncestor = value;
            await applyFocusSettings();
          })
      );
  }
}

