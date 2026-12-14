import { App, Notice } from "obsidian";
import type { FilteredFolderNode } from "../types";
import {
  buildMindMapExport,
  type EmbeddedMindMapCallbacks,
  type EmbeddedMindMapHandle,
  type EmbeddedMindMapUpdateOptions,
  type MindMapExportResult,
  type MindMapHeadingDepth,
  type VirtualMindMapPayload,
} from "./mindmap-exporter";

interface MindMapLensPublicApi {
  openVirtualMindMap: (payload: VirtualMindMapPayload) => Promise<unknown>;
  mountEmbeddedMindMap?: (
    containerEl: HTMLElement,
    initialOptions: EmbeddedMindMapUpdateOptions,
    callbacks?: EmbeddedMindMapCallbacks
  ) => EmbeddedMindMapHandle;
}

interface AppWithPlugins extends App {
  plugins?: {
    getPlugin?: (id: string) => unknown;
  };
}

export type MindMapLensStatus =
  | { state: "ready"; plugin: MindMapLensPublicApi }
  | { state: "outdated" }
  | { state: "missing" };

export interface OpenInMindMapOptions {
  rootTitle: string;
  headingDepth: MindMapHeadingDepth;
  onlyMatched?: boolean;
  /** 为 true 时新开独立页签；默认复用 Vault-Lens 同源导图页签 */
  newTab?: boolean;
  /** 自定义页签复用键，默认 "vault-lens" */
  sourceId?: string;
}

export type EmbeddedMindMapAvailability =
  | {
      state: "ready";
      mount: NonNullable<MindMapLensPublicApi["mountEmbeddedMindMap"]>;
    }
  | { state: "outdated" }
  | { state: "missing" };

/**
 * 软依赖检测：探测 MindMap Lens 是否支持内联嵌入式画布挂载（mountEmbeddedMindMap）。
 */
export function getEmbeddedMindMapAvailability(
  app: App
): EmbeddedMindMapAvailability {
  const plugin = (app as AppWithPlugins).plugins?.getPlugin?.("mindmap-lens");
  if (!plugin || typeof plugin !== "object") {
    return { state: "missing" };
  }
  const candidate = plugin as Partial<MindMapLensPublicApi>;
  if (typeof candidate.mountEmbeddedMindMap === "function") {
    return {
      state: "ready",
      mount: candidate.mountEmbeddedMindMap.bind(candidate),
    };
  }
  return { state: "outdated" };
}

export function computeDefaultExpandDepth(
  folder: FilteredFolderNode,
  headingDepth: MindMapHeadingDepth,
  nodeCount: number
): number {
  return folder.subfolders.length === 0 &&
    headingDepth >= 2 &&
    nodeCount <= 120
    ? 3
    : 2;
}

export function buildEmbeddedMindMapPayload(
  folder: FilteredFolderNode,
  options: {
    rootTitle: string;
    headingDepth: MindMapHeadingDepth;
    onlyMatched?: boolean;
    resetView?: boolean;
  }
): { exported: MindMapExportResult; updateOptions: EmbeddedMindMapUpdateOptions } {
  const exported = buildMindMapExport(folder, {
    rootTitle: options.rootTitle,
    headingDepth: options.headingDepth,
    onlyMatched: options.onlyMatched,
  });

  const defaultExpandDepth = computeDefaultExpandDepth(
    folder,
    options.headingDepth,
    exported.nodeCount
  );

  return {
    exported,
    updateOptions: {
      title: options.rootTitle,
      sourcePath: folder.path,
      sheet: exported.sheet,
      markdown: exported.markdown,
      defaultExpandDepth,
      resetView: options.resetView,
    },
  };
}

/**
 * 软依赖检测：安全探测 MindMap Lens 是否已启用并具备独立虚拟导图公开接口。
 */
export function getMindMapLensStatus(app: App): MindMapLensStatus {
  const plugin = (app as AppWithPlugins).plugins?.getPlugin?.("mindmap-lens");
  if (!plugin || typeof plugin !== "object") {
    return { state: "missing" };
  }
  const candidate = plugin as Partial<MindMapLensPublicApi>;
  if (typeof candidate.openVirtualMindMap === "function") {
    return { state: "ready", plugin: candidate as MindMapLensPublicApi };
  }
  return { state: "outdated" };
}

async function copyMarkdownFallback(
  markdown: string,
  noticeMsg: string
): Promise<void> {
  try {
    await navigator.clipboard.writeText(markdown);
    new Notice(noticeMsg);
  } catch {
    new Notice(`${noticeMsg}（剪贴板写入失败，请检查权限）`);
  }
}

/**
 * 将指定目录子树直接发送到 MindMap Lens 独立导图视图（零磁盘写入）；
 * 若未安装/未启用或版本过旧，自动降级为复制兼容 Markdown 到剪贴板。
 */
export async function openFolderInMindMapLens(
  app: App,
  folder: FilteredFolderNode,
  options: OpenInMindMapOptions
): Promise<boolean> {
  const exported = buildMindMapExport(folder, {
    rootTitle: options.rootTitle,
    headingDepth: options.headingDepth,
    onlyMatched: options.onlyMatched,
  });

  if (exported.nodeCount <= 1) {
    new Notice("当前范围没有可导出的文件或子目录");
    return false;
  }

  const status = getMindMapLensStatus(app);
  if (status.state === "missing") {
    await copyMarkdownFallback(
      exported.markdown,
      "未启用 MindMap Lens 插件，已将当前范围的导图 Markdown 复制到剪贴板"
    );
    return false;
  }

  if (status.state === "outdated") {
    await copyMarkdownFallback(
      exported.markdown,
      "当前 MindMap Lens 版本暂不支持独立联动视图，请更新插件；已将导图 Markdown 复制到剪贴板"
    );
    return false;
  }

  const defaultExpandDepth = computeDefaultExpandDepth(
    folder,
    options.headingDepth,
    exported.nodeCount
  );

  await status.plugin.openVirtualMindMap({
    sourceId: options.sourceId ?? "vault-lens",
    newTab: Boolean(options.newTab),
    title: options.rootTitle,
    sourceLabel: "Vault-Lens",
    sourcePath: folder.path,
    sheet: exported.sheet,
    markdown: exported.markdown,
    showMarkdownOptions: false,
    defaultExpandDepth,
  });

  if (exported.truncated) {
    new Notice(
      `导图节点较多，已截断至前 ${exported.nodeCount} 个节点（可先钻入子目录或切回目录模式查看更聚焦的导图）`
    );
  }
  return true;
}
