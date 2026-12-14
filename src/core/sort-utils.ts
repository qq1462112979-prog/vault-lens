import type { TFile } from "obsidian";
import type { FileNode, FolderNode, SortMode, SupportedFileKind } from "../types";

const naturalCollator = new Intl.Collator("zh-Hans-CN", {
  numeric: true,
  sensitivity: "base",
});

export function compareNatural(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

export function detectFileKind(file: TFile): SupportedFileKind {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith(".univer.md")) {
    return "sheet";
  }

  const ext = file.extension.toLowerCase();
  if (ext === "md") return "markdown";
  if (ext === "canvas") return "canvas";
  if (ext === "pdf") return "pdf";
  return "other";
}

export function getFileDisplayName(file: TFile, kind: SupportedFileKind): string {
  if (kind === "sheet") {
    return file.name.replace(/\.univer\.md$/i, "");
  }
  if (kind === "markdown" || kind === "canvas" || kind === "pdf") {
    return file.basename;
  }
  return file.name;
}

export function isEntryNoteFile(
  file: TFile,
  kind: SupportedFileKind,
  parentFolderName: string,
  entryPrefixes: string[]
): boolean {
  if (kind !== "markdown") return false;

  const base = file.basename.trim();
  const baseLower = base.toLowerCase();

  if (baseLower === "index" || baseLower === "readme") {
    return true;
  }

  if (parentFolderName && base === parentFolderName) {
    return true;
  }

  for (const rawPrefix of entryPrefixes) {
    if (!rawPrefix) continue;
    if (file.basename.startsWith(rawPrefix)) {
      return true;
    }
  }

  return false;
}

function getEntryPriority(node: FileNode, parentFolderName: string): number {
  if (!node.isEntryNote) return 10;
  const baseLower = node.file.basename.trim().toLowerCase();
  if (baseLower === "index") return 0;
  if (parentFolderName && node.file.basename.trim() === parentFolderName) return 1;
  return 2;
}

export function sortFileNodes(
  files: FileNode[],
  parentFolderName: string,
  sortMode: SortMode
): FileNode[] {
  return [...files].sort((a, b) => {
    const prioDiff =
      getEntryPriority(a, parentFolderName) - getEntryPriority(b, parentFolderName);
    if (prioDiff !== 0) return prioDiff;

    if (sortMode === "mtime-desc") {
      const timeDiff = b.mtime - a.mtime;
      if (timeDiff !== 0) return timeDiff;
    }

    return compareNatural(a.displayName, b.displayName);
  });
}

export function sortFolderNodes(folders: FolderNode[]): FolderNode[] {
  return [...folders].sort((a, b) => compareNatural(a.name, b.name));
}

export function normalizeFolderPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .trim();
}

export function getParentFolderPath(rawPath: string): string {
  const normalized = normalizeFolderPath(rawPath);
  if (!normalized) return "";
  const idx = normalized.lastIndexOf("/");
  return idx > 0 ? normalized.slice(0, idx) : "";
}

