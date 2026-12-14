import { App, TFile, TFolder } from "obsidian";
import type {
  FileNode,
  FolderNode,
  HeadingItem,
  PropertyBadge,
  VaultLensSettings,
} from "../types";
import {
  detectFileKind,
  getFileDisplayName,
  isEntryNoteFile,
  normalizeFolderPath,
  sortFileNodes,
  sortFolderNodes,
} from "./sort-utils";

/** 屏蔽技术/系统元数据键，避免污染 YAML 属性筛选下拉列表 */
const IGNORED_PROPERTY_KEYS = new Set<string>([
  "position",
  "tags",
  "tag",
  "aliases",
  "alias",
  "cssclasses",
  "cssclass",
  "publish",
  "version",
  "session_id",
  "modelKey",
  "override_system_prompt",
  "require_confirmation",
]);

export class VaultIndexer {
  private app: App;

  constructor(app: App) {
    this.app = app;
  }

  public buildTree(settings: VaultLensSettings): FolderNode {
    const root = this.app.vault.getRoot();
    const excludedSet = settings.excludedFolders
      .map(normalizeFolderPath)
      .filter(Boolean);

    return this.indexFolder(root, excludedSet, settings);
  }

  private isExcluded(folderPath: string, excludedPaths: string[]): boolean {
    if (!folderPath) return false;
    const normalized = normalizeFolderPath(folderPath);
    for (const excluded of excludedPaths) {
      if (normalized === excluded || normalized.startsWith(`${excluded}/`)) {
        return true;
      }
    }
    return false;
  }

  private indexFolder(
    folder: TFolder,
    excludedPaths: string[],
    settings: VaultLensSettings
  ): FolderNode {
    const folderPath = normalizeFolderPath(folder.path);
    const directFiles: FileNode[] = [];
    const subfolders: FolderNode[] = [];

    for (const child of folder.children) {
      if (child instanceof TFolder) {
        if (this.isExcluded(child.path, excludedPaths)) continue;
        subfolders.push(this.indexFolder(child, excludedPaths, settings));
      } else if (child instanceof TFile) {
        directFiles.push(this.indexFile(child, folder.name, settings));
      }
    }

    const sortedFiles = sortFileNodes(directFiles, folder.name, settings.sortMode);
    const sortedSubfolders = sortFolderNodes(subfolders);

    let totalFileCount = sortedFiles.length;
    let totalSubfolderCount = sortedSubfolders.length;

    for (const sub of sortedSubfolders) {
      totalFileCount += sub.totalFileCount;
      totalSubfolderCount += sub.totalSubfolderCount;
    }

    return {
      folder,
      path: folderPath,
      name: folderPath ? folder.name : this.app.vault.getName(),
      directFiles: sortedFiles,
      subfolders: sortedSubfolders,
      totalFileCount,
      totalSubfolderCount,
    };
  }

  private indexFile(
    file: TFile,
    parentFolderName: string,
    settings: VaultLensSettings
  ): FileNode {
    const kind = detectFileKind(file);
    const displayName = getFileDisplayName(file, kind);
    const isEntryNote = isEntryNoteFile(
      file,
      kind,
      parentFolderName,
      settings.entryPrefixes
    );

    const headings: HeadingItem[] = [];
    const tagSet = new Set<string>();
    const frontmatterBadges: PropertyBadge[] = [];
    const properties: Record<string, string[]> = {};

    if (kind === "markdown") {
      const cache = this.app.metadataCache.getFileCache(file);

      if (cache?.headings) {
        for (const h of cache.headings) {
          const cleanHeading = h.heading.trim();
          if (!cleanHeading) continue;
          headings.push({
            heading: cleanHeading,
            level: h.level,
            line: h.position.start.line,
          });
        }
      }

      if (cache?.tags) {
        for (const t of cache.tags) {
          const clean = t.tag.replace(/^#/, "").trim();
          if (clean) tagSet.add(clean);
        }
      }

      const fm = cache?.frontmatter;
      if (fm) {
        this.extractFrontmatterTags(fm.tags, tagSet);
        this.extractFrontmatterTags(fm.tag, tagSet);

        for (const [key, rawVal] of Object.entries(fm)) {
          if (IGNORED_PROPERTY_KEYS.has(key)) continue;
          const values = this.extractPropertyValues(rawVal);
          if (values.length > 0) {
            properties[key] = values;
          }
        }

        for (const key of settings.displayProperties) {
          const rawVal = fm[key];
          const formatted = this.formatFrontmatterValue(rawVal);
          if (formatted) {
            frontmatterBadges.push({ key, value: formatted });
          }
        }
      }
    }

    return {
      file,
      path: file.path,
      folderPath: normalizeFolderPath(file.parent?.path ?? ""),
      name: file.name,
      displayName,
      kind,
      isEntryNote,
      headings,
      tags: Array.from(tagSet),
      frontmatterBadges,
      properties,
      mtime: file.stat.mtime,
    };
  }

  private extractFrontmatterTags(raw: unknown, target: Set<string>): void {
    if (!raw) return;
    if (typeof raw === "string") {
      for (const part of raw.split(/[,\s]+/)) {
        const clean = part.replace(/^#/, "").trim();
        if (clean) target.add(clean);
      }
      return;
    }
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === "string") {
          const clean = item.replace(/^#/, "").trim();
          if (clean) target.add(clean);
        }
      }
    }
  }

  private extractPropertyValues(raw: unknown): string[] {
    if (raw === null || raw === undefined) return [];
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      return trimmed ? [trimmed] : [];
    }
    if (typeof raw === "number" || typeof raw === "boolean") {
      return [String(raw)];
    }
    if (Array.isArray(raw)) {
      const out: string[] = [];
      for (const item of raw) {
        if (typeof item === "string") {
          const t = item.trim();
          if (t) out.push(t);
        } else if (typeof item === "number" || typeof item === "boolean") {
          out.push(String(item));
        }
      }
      return Array.from(new Set(out));
    }
    return [];
  }

  private formatFrontmatterValue(raw: unknown): string {
    const vals = this.extractPropertyValues(raw);
    if (vals.length === 0) return "";
    const first = vals.slice(0, 2).join(" / ");
    const truncated = first.length > 22 ? `${first.slice(0, 22)}…` : first;
    return vals.length > 2 ? `${truncated} +${vals.length - 2}` : truncated;
  }

  public findFolderNode(root: FolderNode, targetPath: string): FolderNode | null {
    const normalized = normalizeFolderPath(targetPath);
    if (!normalized) return root;

    const segments = normalized.split("/");
    let current: FolderNode = root;

    for (const seg of segments) {
      const next = current.subfolders.find((sub) => sub.folder.name === seg);
      if (!next) return null;
      current = next;
    }

    return current;
  }

  public getBreadcrumbs(
    root: FolderNode,
    focusedPath: string
  ): Array<{ name: string; path: string }> {
    const crumbs: Array<{ name: string; path: string }> = [
      { name: root.name || "全库", path: "" },
    ];
    const normalized = normalizeFolderPath(focusedPath);
    if (!normalized) return crumbs;

    const segments = normalized.split("/");
    let acc = "";
    for (const seg of segments) {
      acc = acc ? `${acc}/${seg}` : seg;
      crumbs.push({ name: seg, path: acc });
    }
    return crumbs;
  }
}
