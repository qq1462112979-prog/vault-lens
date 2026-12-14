# Vault-Lens

面向 Obsidian 知识库的**自适应层级卡片内容地图**与**内置文件树聚焦联动**插件。

Vault-Lens 为全库或任意专题目录提供高信息密度的鸟瞰视图（MOC），坚持**纯视图只读**原则——零修改 `.md` 笔记原文，即可完成跨层目录浏览、笔记大纲预览、拼音多维检索与左侧文件树联动导航。

---

## 核心特性

### 1. 自适应双态视图与视觉层级
- **目录卡片模式（收纳盒形态）**：展示各子专题下的直属文件、内嵌可展开大纲与底部二级子目录钻入入口；顶部设有独立的「当前目录文件」网格栏，明确区分置顶文件与下级子目录。
- **笔记大纲模式（左装订文档形态）**：钻入无子目录的底层专题时自动切换，卡片左侧以 3px 语义色导轨区分文档类型（入口页、Markdown、画布、表格、PDF），展示 YAML 属性胶囊、Tag 胶囊与可点击跳转的多级标题大纲。
- **行优先平衡瀑布流**：基于权重与容器宽度动态计算列数，消除传统网格高低卡片错位留白。

### 2. 面向工程知识库的混合文件与筛选引擎
- **多文件类型原生识别**：统一展示 `.md`、`.canvas`、`.univer.md`（Sheet Plus 表格）、`.pdf` 及可选其他附件。
- **入口页自动置顶**：自动识别 `index.md`、`README.md`、与目录同名笔记及自定义前缀（默认 `- ` / `-`）的入口笔记并高亮置顶。
- **实时中文拼音与多维过滤**：基于 `pinyin-pro` 支持中文、全拼、拼音首字母多词 `AND` 匹配（覆盖目录名、文件名、标签、属性与多级标题）；`筛选 ▾` 弹层支持按文件类型、Tag 与 YAML 属性键值二级联动过滤。

### 3. 内置文件树聚焦（Folder Focus）与轻度耦合联动
- **联动模式（默认）**：内置完整的原生文件树聚焦能力（双击文件夹钻入、双行面包屑导航、`Alt+←/→/↑/Esc` 快捷键、折叠态高亮当前笔记最深可见父目录），与 Vault-Lens 双向同步；联动时自动隐藏重复的「专题快选」抽屉与顶栏面包屑。
- **独立模式**：可在设置页随时关闭「与 Vault-Lens 内容地图双向联动」，地图立即恢复自带面包屑与左侧「专题快选」抽屉，或一键关闭内置文件树聚焦恢复纯原生文件树。
- **鼠标后退侧键返回上一级**：鼠标悬停在左侧文件树或 Vault-Lens 视图区域内按下后退侧键（`XButton1`），直接返回当前目录的上一级父目录，不影响正文编辑区的原生侧键行为。

---

## 常用交互

| 操作 | 行为 |
| :--- | :--- |
| 单击文件 / 大纲标题 | 在当前标签页打开并跳转到对应标题 |
| `Ctrl + 单击`（macOS 为 `Cmd`） | 在新标签页打开 |
| 鼠标悬停文件 | 触发 Obsidian 原生 Page Preview |
| 右键文件夹 / 文件 | 钻入、新建笔记、收藏专题、在文件树中定位、在系统资源管理器中打开 |
| 文件树双击文件夹 | 聚焦钻入该目录（联动模式下同步刷新 Vault-Lens） |
| `Alt+←` / `Alt+→` / `Alt+↑` / `Esc` | 文件树历史后退 / 前进 / 上一级 / 退出聚焦 |
| 鼠标后退侧键（文件树或地图区域内） | 直接返回当前目录的上一级父目录 |

---

## 开发与构建

### 环境要求
- Node.js >= 20
- Obsidian Desktop >= 1.5.0

### 安装依赖与构建
```bash
npm install
npm run typecheck   # 仅执行 TypeScript 类型检查
npm run build       # 类型检查 + 生产构建（输出 main.js）
npm run dev         # 监听源码改动自动重编
```

### 自动同步到 Obsidian 库
[esbuild.config.mjs](./esbuild.config.mjs) 支持在构建成功后自动将 `main.js`、`manifest.json`、`styles.css` 复制到目标库的 `.obsidian/plugins/vault-lens` 目录（不会覆盖库内 `data.json`）。

可通过环境变量 `OBSIDIAN_PLUGIN_DIR` 指定目标路径，或在工程根目录创建 `.env.local`（已加入 `.gitignore`，不会被提交）：
```text
# .env.local
OBSIDIAN_PLUGIN_DIR=D:\MyVault\.obsidian\plugins\vault-lens
```
```powershell
# 或通过 PowerShell 临时环境变量指定
$env:OBSIDIAN_PLUGIN_DIR="D:\MyVault\.obsidian\plugins\vault-lens"
npm run build
```

---

## 工程结构

```text
├── manifest.json            # Obsidian 插件元数据（id: vault-lens）
├── versions.json            # 版本兼容性映射
├── package.json             # 依赖与构建脚本
├── esbuild.config.mjs       # 打包与自动同步脚本
├── styles.css               # 主题自适应样式（.vl-* 与 .vl-ffe-* 命名空间隔离）
└── src/
    ├── main.ts              # 插件入口、命令注册、数据持久化与兼容迁移
    ├── settings.ts          # 设置页（目录过滤、布局、侧键导航与内置 Folder Focus 配置）
    ├── types.ts             # 核心数据结构与默认配置
    ├── core/                # 纯逻辑与公共基础设施
    │   ├── vault-indexer.ts     # 全库内存索引（目录/文件/标题/Tag/YAML）
    │   ├── filter-engine.ts     # 多维筛选与范围级 Tag/YAML 聚合
    │   ├── pinyin-matcher.ts    # 拼音全拼与首字母缓存匹配器
    │   ├── sort-utils.ts        # 中文自然排序、文件类型与入口页判定
    │   ├── focus-bridge.ts      # 内容地图与文件树聚焦之间的轻量事件总线
    │   └── mouse-nav.ts         # 容器级鼠标后退侧键返回上一级目录封装
    ├── focus/               # 内置可启停的文件树聚焦子模块
    │   ├── folder-focus-controller.ts  # 文件树接管、防闪烁守卫与历史栈管理
    │   ├── breadcrumb-bar.ts           # 文件树顶部双行面包屑与快捷入口
    │   ├── explorer-sync.ts            # 原生虚拟滚动同步与展开态保护
    │   ├── path-utils.ts               # 路径可见性计算、折叠祖先查找与历史栈
    │   └── types.ts                    # Folder Focus 专属配置类型
    └── view/                # Vault-Lens 内容地图视图层
        ├── content-map-view.ts         # ItemView 宿主与状态编排
        ├── toolbar-renderer.ts         # 悬浮命令栏、搜索框与筛选 Popover
        ├── drawer-renderer.ts          # 独立模式下的左侧专题快选抽屉
        ├── folder-card-renderer.ts     # 顶部直达文件栏与目录卡片瀑布流
        ├── note-card-renderer.ts       # 笔记大纲卡片与属性/Tag 交互
        ├── masonry-layout.ts           # 行优先平衡瀑布流排版器
        ├── new-note-modal.ts           # 快捷新建笔记弹窗
        └── ui-helpers.ts               # createClickable、Page Preview 与右键菜单
```

---

## 注意事项
- **与旧版插件冲突提示**：若你此前单独安装过 `Folder Focus Explorer`（`folder-focus-explorer`），请在 Obsidian「第三方插件」中先关闭它再使用 Vault-Lens 内置的文件树聚焦功能；插件启动时也会自动检测并提示，避免双面包屑冲突。
- **只读安全**：除在地图内主动点击 `+ 新建` 创建新笔记外，本插件不写入或修改任何已有笔记文件。

