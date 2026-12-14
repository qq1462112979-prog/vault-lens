import type { BreadcrumbSegment, ItemVisibility } from "./types";

export function normalizeVaultPath(rawPath?: string | null): string {
  if (!rawPath) return "";
  return rawPath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

export function getParentPath(path: string): string {
  const normalized = normalizeVaultPath(path);
  if (!normalized) return "";
  const idx = normalized.lastIndexOf("/");
  return idx === -1 ? "" : normalized.slice(0, idx);
}

export function getAncestorPaths(focusPath: string): string[] {
  const normalized = normalizeVaultPath(focusPath);
  if (!normalized) return [];
  const parts = normalized.split("/");
  const ancestors: string[] = [""];
  let acc = "";
  for (let i = 0; i < parts.length - 1; i++) {
    acc = acc ? `${acc}/${parts[i]}` : parts[i];
    ancestors.push(acc);
  }
  return ancestors;
}

export function getItemVisibility(
  focusPath: string,
  itemPath: string
): ItemVisibility {
  const focus = normalizeVaultPath(focusPath);
  const item = normalizeVaultPath(itemPath);

  if (!focus) return "descendant";
  if (!item) return "ancestor";
  if (item === focus) return "focused";
  if (item.startsWith(`${focus}/`)) return "descendant";
  if (focus.startsWith(`${item}/`)) return "ancestor";
  return "hidden";
}

export function buildBreadcrumbSegments(
  focusPath: string,
  vaultName: string
): BreadcrumbSegment[] {
  const rootLabel = vaultName.trim() || "Vault";
  const segments: BreadcrumbSegment[] = [{ label: rootLabel, path: "" }];
  const normalized = normalizeVaultPath(focusPath);
  if (!normalized) return segments;

  const parts = normalized.split("/");
  let acc = "";
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : part;
    segments.push({ label: part, path: acc });
  }
  return segments;
}

export function findDeepestVisibleCollapsedAncestor(
  activeFilePath: string,
  focusPath: string,
  isFolderCollapsed: (folderPath: string) => boolean
): string | null {
  const filePath = normalizeVaultPath(activeFilePath);
  if (!filePath) return null;

  const focus = normalizeVaultPath(focusPath);
  if (focus && !filePath.startsWith(`${focus}/`)) {
    return null;
  }

  const parentDir = getParentPath(filePath);
  if (!parentDir) return null;

  const parts = parentDir.split("/");
  const candidateAncestors: string[] = [];
  let acc = "";
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : part;
    if (!focus || acc.startsWith(`${focus}/`)) {
      candidateAncestors.push(acc);
    }
  }

  for (const ancestor of candidateAncestors) {
    if (isFolderCollapsed(ancestor)) {
      return ancestor;
    }
  }
  return null;
}

export class NavigationHistory {
  private stack: string[] = [""];
  private cursor = 0;
  private maxEntries: number;

  constructor(maxEntries = 100) {
    this.maxEntries = maxEntries;
  }

  public get current(): string {
    return this.stack[this.cursor] ?? "";
  }

  public get canBack(): boolean {
    return this.cursor > 0;
  }

  public get canForward(): boolean {
    return this.cursor < this.stack.length - 1;
  }

  public push(rawPath: string): void {
    const target = normalizeVaultPath(rawPath);
    if (target === this.current) return;

    if (this.cursor < this.stack.length - 1) {
      this.stack = this.stack.slice(0, this.cursor + 1);
    }
    this.stack.push(target);
    if (this.stack.length > this.maxEntries) {
      this.stack.shift();
    }
    this.cursor = this.stack.length - 1;
  }

  public back(): string | null {
    if (!this.canBack) return null;
    this.cursor -= 1;
    return this.current;
  }

  public forward(): string | null {
    if (!this.canForward) return null;
    this.cursor += 1;
    return this.current;
  }

  public syncRename(oldRawPath: string, newRawPath: string): void {
    const oldPath = normalizeVaultPath(oldRawPath);
    const newPath = normalizeVaultPath(newRawPath);
    if (!oldPath || oldPath === newPath) return;

    this.stack = this.stack.map((entry) => {
      if (entry === oldPath) return newPath;
      if (entry.startsWith(`${oldPath}/`)) {
        return `${newPath}${entry.slice(oldPath.length)}`;
      }
      return entry;
    });
  }

  public syncDelete(deletedRawPath: string): string {
    const deleted = normalizeVaultPath(deletedRawPath);
    if (!deleted) return this.current;

    const fallback = getParentPath(deleted);
    const mapped = this.stack.map((entry) => {
      if (entry === deleted || entry.startsWith(`${deleted}/`)) {
        return fallback;
      }
      return entry;
    });

    const deduped: string[] = [];
    let newCursor = 0;
    mapped.forEach((entry, idx) => {
      if (deduped.length === 0 || deduped[deduped.length - 1] !== entry) {
        deduped.push(entry);
      }
      if (idx === this.cursor) {
        newCursor = deduped.length - 1;
      }
    });

    this.stack = deduped.length > 0 ? deduped : [""];
    this.cursor = Math.min(Math.max(newCursor, 0), this.stack.length - 1);
    return this.current;
  }

  public reset(): void {
    this.stack = [""];
    this.cursor = 0;
  }
}

