# AGENTS.md — Vault-Lens 开发协作指南

本文档面向参与 **Vault-Lens**（`id: "vault-lens"`）开发与维护的 AI Agent 及开发者，用于约束架构边界、样式规范与验证流程，避免回归与隐蔽坑点。

---

## 1. 项目定位与核心红线

1. **纯视图只读原则**
   - 本插件是知识库浏览与导航视图，除用户通过 `NewNoteModal` / `NewFolderModal` / `ConfirmDeleteModal`（仅限 `app.fileManager.trashFile()` 移入回收站，严禁调用 `vault.delete()` 永久删盘）主动触发显式文件管理操作外，**严禁修改任何现有 `.md` 文件正文或 Frontmatter**。
   - 严禁在构建脚本或运行时修改目标库内的 `community-plugins.json` 或覆盖用户的 `data.json`。
2. **原生 TypeScript + Obsidian API，零前端框架**
   - 不引入 React、Vue、Svelte 或 Tailwind；全部 DOM 通过 Obsidian 原生 helper（`createDiv` / `createSpan` / `setIcon`）与模块内渲染器构建，保持打包轻量化与可预测性。
3. **轻度耦合架构边界（严格遵守）**
   - `src/focus/`（内置 Folder Focus）与 `src/view/`（Vault-Lens 内容地图）**严禁直接互引内部 DOM、渲染器或私有状态**。
   - 两端目录焦点同步**只能**通过 `src/core/focus-bridge.ts`（`FocusBridge`）事件总线完成；跨模块共享的无状态工具（如路径处理、鼠标侧键封装）必须下沉到 `src/core/`。
   - `FolderFocusController` 必须保持完整可启停：`stop()` 必须彻底释放全部事件监听、`MutationObserver`、DOM 样式类、工具栏注入按钮与面包屑节点，且启动前必须保留对旧版独立插件 `folder-focus-explorer` 的冲突检测。

---

## 2. UI 与 CSS 铁律（防止已知坑点回归）

1. **禁止在主视图使用原生 `<button>` 元素**
   - Obsidian 核心及第三方主题（如 Things Customizer）存在高权重全局样式 `button:not(.clickable-icon)`（权重 `0,1,1`），会劫持单类 `.vl-*` 按钮样式，使其变成灰底居中方块按钮。
   - 主视图中所有可点击元素**必须**统一使用 `src/view/ui-helpers.ts` 的 `createClickable()`（输出 `<div role="button" tabindex="0">` 并内置键盘 `Enter` / `Space` 支持）。仅弹窗（`NewNoteModal`）内的标准提交/取消按钮可使用原生 `<button>`。
2. **CSS 命名空间与主题自适应**
   - 内容地图样式统一前缀 `.vl-*`；内置文件树聚焦样式统一前缀 `.vl-ffe-*`，互不污染且不改写 Obsidian 全局组件样式。
   - 卡片与槽底表面层级必须基于 `color-mix()` 与 Obsidian CSS 变量（`--background-primary`、`--interactive-accent`、`--text-normal`、`--text-muted`）推导，避免写死纯色导致深/浅色主题或低对比度暗色主题（如背景 `#0C0F12`）卡片与画布融为一体。
3. **既定视觉语义语法（改样式时勿破坏区分度）**
   - **目录卡片（`.vl-folder-card`）**：收纳盒形态——全宽微深色抬升头区（`.vl-folder-head`）+ `folder` 图标 + 正文列表 + 底部虚线分隔的子目录钻入区（`.vl-subfolder-footer`，带 `folder` 图标与 `›` 箭头）。
   - **笔记大纲卡片（`.vl-note-card`）**：左装订文档形态——左侧 `3px` 语义色竖线（通过 `--vl-note-rail-color` 变量控制，并在 `:hover` 中显式保留 `border-left-color`，防止被 `.vl-card:hover` 的 `border-color` 覆盖）+ 文件类型图标 + 细线分隔的大纲正文。
   - **顶部直达文件（`.vl-direct-banner`）**：浅槽底 + 顶部标题行 + 等高网格文档小卡片，必须与目录卡片底部子目录轮廓芯片保持明显形态区分。
   - **标题与条目亮度分层**：卡片标题维持 `16px / 650` 与高对比 `--text-normal`；普通文件行与大纲正文维持 `13.5px` 与降阶亮度（悬停再提亮），防止标题融进列表。

---

## 3. 交互与事件安全规范

1. **联动 / 独立模式一致性**
   - 联动模式开关存储在 `settings.folderFocus.syncWithContentMap`（不再放在视图工具栏）；联动模式生效条件为 `settings.folderFocus.syncWithContentMap && folderFocus.isRunning()`。
   - 联动模式开启时：隐藏地图内「专题快选」抽屉及顶栏抽屉开关，面包屑钻入导航交由左侧 Folder Focus 接管。
   - 切换模式时需通过 `requestAnimationFrame` 重新测量主画布宽度并校准瀑布流列数。
2. **鼠标侧键拦截边界（`src/core/mouse-nav.ts`）**
   - 仅拦截 `evt.button === 3`（鼠标后退侧键），语义为**始终返回当前目录的上一级父目录**。
   - 必须通过 `container.contains(evt.target)` 严格限定在左侧文件树容器或 Vault-Lens 视图容器内生效，绝不能全局拦截正文编辑区或弹窗的原生侧键。
   - `mouseup` 触发 `onGoUp()` 需放进 `queueMicrotask`，避免同步重绘销毁事件源节点影响同次点击的 `auxclick` 清理。
3. **输入法（IME）兼容**
   - 工具栏搜索框必须保留 `compositionstart` / `compositionend` 监听，避免中文拼音输入过程中高频重渲染或吞字。

---

## 4. 模块职责速查

| 目录 / 文件 | 核心职责 |
| :--- | :--- |
| `src/main.ts` | 插件生命周期、命令注册、`FocusBridge` 装配、数据加载与旧版字段兼容迁移 |
| `src/settings.ts` | 设置页 UI（目录过滤、视图布局、鼠标侧键、内置 Folder Focus 独立配置区与冲突提示） |
| `src/types.ts` | `VaultLensSettings`、`VaultLensViewState`、过滤与树节点类型定义 |
| `src/core/vault-indexer.ts` | 基于 `app.vault` + `app.metadataCache` 的纯内存树索引 |
| `src/core/filter-engine.ts` | 文件类型 / Tag / YAML 键值 / 拼音搜索组合过滤与当前范围元数据聚合 |
| `src/core/pinyin-matcher.ts` | `pinyin-pro` 缓存匹配器（原文 / 全拼 / 首字母多词 AND） |
| `src/core/sort-utils.ts` | 中文自然排序、混合文件类型识别、入口页判定与路径归一化 |
| `src/core/focus-bridge.ts` | 带来源标记与去重的焦点同步事件总线 |
| `src/core/mouse-nav.ts` | 容器作用域鼠标后退侧键拦截与防穿透封装 |
| `src/focus/*` | 自包含的 File Explorer 聚焦、双行面包屑、虚拟滚动同步与三阶段展开守卫 |
| `src/view/*` | 内容地图 `ItemView`、悬浮工具栏、快选抽屉、目录/笔记卡片瀑布流与弹窗 |

---

## 5. 构建、验证与 Git 规范

1. **每次改动后的必跑验证**
   ```bash
   npm run build
   ```
   - 该命令串联 `tsc -noEmit -skipLibCheck` 与 `esbuild` 生产构建，并在零报错时自动同步 `main.js`、`manifest.json`、`styles.css` 到本地目标库插件目录（可通过 `OBSIDIAN_PLUGIN_DIR` 覆盖）。
2. **Git 提交流程**
   - 提交前必须检查 `git status` 与 `git diff`，仅按明确文件路径 `git add <files>`，禁止盲目执行 `git add -A` / `git add .`。
   - `main.js`、`node_modules/`、`data.json`、`.env.local` 与 `*.map` 已在 `.gitignore` 中忽略，不要强制提交构建产物或用户私有配置。

