import type {
  FilteredFileNode,
  FilteredFolderNode,
  HeadingItem,
  SupportedFileKind,
} from "../types";

/**
 * 与 MindMap Lens 兼容的轻量结构化契约（零编译期强依赖）。
 */
export interface VirtualMindLink {
  label: string;
  href: string;
}

export interface VirtualMindNode {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  notes?: string;
  labels?: string[];
  href?: string;
  links?: VirtualMindLink[];
  children: VirtualMindNode[];
}

export interface VirtualMindSheet {
  id: string;
  title: string;
  rootTopic: VirtualMindNode | null;
  topicCount: number;
}

export interface VirtualMindMapPayload {
  sourceId?: string;
  newTab?: boolean;
  title: string;
  sourceLabel?: string;
  sourcePath?: string;
  markdown?: string;
  sheet?: VirtualMindSheet;
  splitMode?: "mixed" | "headings-only" | "lists-only";
  showMarkdownOptions?: boolean;
  defaultExpandDepth?: number;
}

export type EmbeddedLayoutDirection = "right" | "balanced";

export interface EmbeddedMindMapUpdateOptions {
  title: string;
  sourcePath?: string;
  sheet?: VirtualMindSheet;
  markdown?: string;
  splitMode?: "mixed" | "headings-only" | "lists-only";
  defaultExpandDepth?: number;
  resetView?: boolean;
}

export interface EmbeddedMindMapCallbacks {
  onNodeContextMenu?: (node: VirtualMindNode, evt: MouseEvent) => void;
  getInspectorAction?: (
    node: VirtualMindNode
  ) => { label: string; onClick: () => void } | null;
  onFocusBranchChange?: (focusedNode: VirtualMindNode | null) => void;
}

export interface EmbeddedMindMapHandle {
  update(options: EmbeddedMindMapUpdateOptions): void;
  expandToLevel(level: number): void;
  collapseToRoot(): void;
  fitToScreen(): void;
  setLayoutDirection(dir: EmbeddedLayoutDirection): void;
  getLayoutDirection(): EmbeddedLayoutDirection;
  clearFocusSubtree(): void;
  exportSvg(filename?: string): void;
  exportPng(filename?: string): Promise<void>;
  applySettingsUpdate(): void;
  destroy(): void;
}

export type MindMapHeadingDepth = 0 | 1 | 2 | 3;

export type MindMapNodeTarget =
  | { kind: "root"; folder: FilteredFolderNode }
  | { kind: "folder"; folder: FilteredFolderNode }
  | { kind: "file"; file: FilteredFileNode }
  | { kind: "heading"; file: FilteredFileNode; heading: string };

export interface MindMapExportOptions {
  /** 导图根标题（根目录通常为库名，子目录为目录名） */
  rootTitle: string;
  /** 是否展开 Markdown 标题大纲：0=仅目录+文件，1..3=含 H1..Hn */
  headingDepth: MindMapHeadingDepth;
  /** 若当前处于筛选状态，是否仅导出命中项 */
  onlyMatched?: boolean;
  /** 是否在节点上附加非 md 类型标记与前 2 个标签 */
  includeLabels?: boolean;
  /** 最大节点保护上限，防止超大库导出卡死画布 */
  maxNodes?: number;
}

export interface MindMapExportResult {
  sheet: VirtualMindSheet;
  markdown: string;
  nodeCount: number;
  truncated: boolean;
  nodeTargets: Map<string, MindMapNodeTarget>;
}

const DEFAULT_MAX_NODES = 1500;

const KIND_BADGE_MAP: Partial<Record<SupportedFileKind, string>> = {
  canvas: "画布",
  sheet: "表格",
  pdf: "PDF",
  other: "文件",
};

function stripMdExt(path: string): string {
  return path.replace(/\.md$/i, "");
}

function buildFileLinkTarget(fileNode: FilteredFileNode): string {
  if (fileNode.kind === "markdown") {
    return stripMdExt(fileNode.path);
  }
  return fileNode.path;
}

function buildFileLabels(
  fileNode: FilteredFileNode,
  includeLabels: boolean
): string[] | undefined {
  if (!includeLabels) return undefined;
  const labels: string[] = [];
  const kindLabel = KIND_BADGE_MAP[fileNode.kind];
  if (kindLabel) {
    labels.push(kindLabel);
  }
  for (const tag of fileNode.tags.slice(0, kindLabel ? 1 : 2)) {
    labels.push(`#${tag}`);
  }
  return labels.length > 0 ? labels : undefined;
}

function folderHasExportableContent(
  folder: FilteredFolderNode,
  onlyMatched: boolean
): boolean {
  if (!onlyMatched) return true;
  if (folder.directFiles.some((f) => f.isFilterMatch)) return true;
  return folder.subfolders.some((sub) =>
    folderHasExportableContent(sub, true)
  );
}

/**
 * 将 Vault-Lens 的当前过滤目录树无损转换为：
 * 1. MindMap Lens 可直接渲染的结构化 MindSheet（免二次 Markdown 解析歧义）；
 * 2. 兼容降级与剪贴板复用的纯文本 Markdown 树。
 */
export function buildMindMapExport(
  folder: FilteredFolderNode,
  options: MindMapExportOptions
): MindMapExportResult {
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
  const onlyMatched = Boolean(options.onlyMatched);
  const includeLabels = options.includeLabels ?? true;
  const headingDepth = options.headingDepth;

  let seq = 0;
  let nodeCount = 0;
  let truncated = false;
  const mdLines: string[] = [`# ${options.rootTitle}`];
  const nodeTargets = new Map<string, MindMapNodeTarget>();

  const createNode = (
    parent: VirtualMindNode | null,
    title: string,
    extra: Partial<Pick<VirtualMindNode, "notes" | "labels" | "href" | "links">> = {}
  ): VirtualMindNode | null => {
    if (nodeCount >= maxNodes) {
      truncated = true;
      return null;
    }
    const id = `vl-mm-${++seq}`;
    const depth = parent ? parent.depth + 1 : 0;
    const node: VirtualMindNode = {
      id,
      parentId: parent ? parent.id : null,
      depth,
      title,
      ...extra,
      children: [],
    };
    if (parent) {
      parent.children.push(node);
    }
    nodeCount += 1;
    return node;
  };

  const rootNoteParts: string[] = [];
  if (folder.path) {
    rootNoteParts.push(`路径：${folder.path}`);
  }
  rootNoteParts.push(
    `范围：${folder.subfolders.length} 个直接子目录 · ${folder.totalFileCount} 份文件`
  );
  if (onlyMatched) {
    rootNoteParts.push("已按当前筛选条件过滤");
  }
  if (headingDepth > 0) {
    rootNoteParts.push(`含 H1${headingDepth > 1 ? `-H${headingDepth}` : ""} 笔记大纲`);
  }

  const rootNode = createNode(null, options.rootTitle, {
    notes: rootNoteParts.join("\n"),
  })!;
  nodeTargets.set(rootNode.id, { kind: "root", folder });

  const appendHeadings = (
    fileNode: FilteredFileNode,
    fileMindNode: VirtualMindNode,
    baseIndentDepth: number
  ): void => {
    if (headingDepth <= 0 || fileNode.kind !== "markdown") return;
    const filteredHeadings = fileNode.headings.filter(
      (h: HeadingItem) => h.level <= headingDepth && h.heading.trim().length > 0
    );
    if (filteredHeadings.length === 0) return;

    const targetBase = stripMdExt(fileNode.path);
    const stack: Array<{ level: number; node: VirtualMindNode; indent: number }> = [];

    for (const h of filteredHeadings) {
      if (nodeCount >= maxNodes) {
        truncated = true;
        break;
      }

      while (stack.length > 0 && stack[stack.length - 1].level >= h.level) {
        stack.pop();
      }

      const parentEntry = stack.length > 0 ? stack[stack.length - 1] : null;
      const parentNode = parentEntry ? parentEntry.node : fileMindNode;
      const indentLevel = parentEntry ? parentEntry.indent + 1 : baseIndentDepth;
      const headingText = h.heading.trim();
      const href = `[[${targetBase}#${headingText}]]`;

      const headingMindNode = createNode(parentNode, headingText, {
        href,
        links: [{ label: headingText, href }],
      });
      if (!headingMindNode) break;
      nodeTargets.set(headingMindNode.id, {
        kind: "heading",
        file: fileNode,
        heading: headingText,
      });

      mdLines.push(
        `${"  ".repeat(indentLevel)}- [[${targetBase}#${headingText}|${headingText}]]`
      );
      stack.push({ level: h.level, node: headingMindNode, indent: indentLevel });
    }
  };

  const appendFolderChildren = (
    currentFolder: FilteredFolderNode,
    parentNode: VirtualMindNode,
    indentDepth: number
  ): void => {
    const files = onlyMatched
      ? currentFolder.directFiles.filter((f) => f.isFilterMatch)
      : currentFolder.directFiles;

    for (const fileNode of files) {
      if (nodeCount >= maxNodes) {
        truncated = true;
        break;
      }
      const linkTarget = buildFileLinkTarget(fileNode);
      const href = `[[${linkTarget}]]`;
      const labels = buildFileLabels(fileNode, includeLabels);
      const fileMindNode = createNode(parentNode, fileNode.displayName, {
        href,
        links: [{ label: fileNode.displayName, href }],
        labels,
      });
      if (!fileMindNode) break;
      nodeTargets.set(fileMindNode.id, { kind: "file", file: fileNode });

      mdLines.push(
        `${"  ".repeat(indentDepth)}- [[${linkTarget}|${fileNode.displayName}]]`
      );

      appendHeadings(fileNode, fileMindNode, indentDepth + 1);
    }

    for (const sub of currentFolder.subfolders) {
      if (nodeCount >= maxNodes) {
        truncated = true;
        break;
      }
      if (!folderHasExportableContent(sub, onlyMatched)) {
        continue;
      }
      const subCount = onlyMatched ? sub.matchedFileCount : sub.totalFileCount;
      const subNode = createNode(parentNode, sub.name, {
        labels: subCount > 0 ? [`${subCount} 项`] : undefined,
      });
      if (!subNode) break;
      nodeTargets.set(subNode.id, { kind: "folder", folder: sub });

      mdLines.push(`${"  ".repeat(indentDepth)}- **${sub.name}**`);
      appendFolderChildren(sub, subNode, indentDepth + 1);
    }
  };

  appendFolderChildren(folder, rootNode, 0);

  const sheet: VirtualMindSheet = {
    id: `vault-lens:${folder.path || "root"}`,
    title: options.rootTitle,
    rootTopic: rootNode,
    topicCount: nodeCount,
  };

  return {
    sheet,
    markdown: mdLines.join("\n"),
    nodeCount,
    truncated,
    nodeTargets,
  };
}
