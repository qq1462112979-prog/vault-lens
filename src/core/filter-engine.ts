import type {
  FileNode,
  FilterCriteria,
  FilteredFileNode,
  FilteredFolderNode,
  FolderNode,
  PropertyOptionGroup,
  TagCountItem,
} from "../types";
import { PinyinMatcher } from "./pinyin-matcher";
import { compareNatural } from "./sort-utils";

export class FilterEngine {
  private matcher: PinyinMatcher;

  constructor(matcher: PinyinMatcher) {
    this.matcher = matcher;
  }

  public filterFolder(
    folder: FolderNode,
    criteria: FilterCriteria
  ): FilteredFolderNode {
    const hasQuery = criteria.query.trim().length > 0;
    const hasTag = criteria.selectedTag.trim().length > 0;
    const hasProp = criteria.selectedPropertyKey.trim().length > 0;
    const hasActiveFilter = hasQuery || hasTag || hasProp;
    const highlightMode = criteria.matchMode === "highlight" && hasActiveFilter;
    const hideEmpty =
      !criteria.showEmptyFolders || (hasActiveFilter && !highlightMode);

    return this.filterRecursive(
      folder,
      criteria,
      false,
      hideEmpty,
      hasActiveFilter,
      highlightMode
    );
  }

  private filterRecursive(
    folder: FolderNode,
    criteria: FilterCriteria,
    ancestorNameMatched: boolean,
    hideEmpty: boolean,
    hasActiveFilter: boolean,
    highlightMode: boolean
  ): FilteredFolderNode {
    const query = criteria.query.trim();
    const matchedFolderName =
      query.length > 0 &&
      folder.path.length > 0 &&
      this.matcher.matches(folder.name, query);
    const folderHit = ancestorNameMatched || matchedFolderName;

    const directFiles: FilteredFileNode[] = [];
    let matchedDirectCount = 0;
    for (const file of folder.directFiles) {
      const filtered = this.matchFile(
        file,
        criteria,
        folderHit,
        hasActiveFilter,
        highlightMode
      );
      if (filtered) {
        directFiles.push(filtered);
        if (filtered.isFilterMatch) {
          matchedDirectCount++;
        }
      }
    }

    const subfolders: FilteredFolderNode[] = [];
    for (const sub of folder.subfolders) {
      const filteredSub = this.filterRecursive(
        sub,
        criteria,
        folderHit,
        hideEmpty,
        hasActiveFilter,
        highlightMode
      );
      if (
        !hideEmpty ||
        filteredSub.totalFileCount > 0 ||
        filteredSub.matchedFolderName
      ) {
        subfolders.push(filteredSub);
      }
    }

    let totalFileCount = directFiles.length;
    let totalSubfolderCount = subfolders.length;
    let matchedFileCount = matchedDirectCount;
    let subHasMatch = false;
    for (const sub of subfolders) {
      totalFileCount += sub.totalFileCount;
      totalSubfolderCount += sub.totalSubfolderCount;
      matchedFileCount += sub.matchedFileCount;
      if (sub.hasFilterMatch) {
        subHasMatch = true;
      }
    }

    const hasFilterMatch =
      hasActiveFilter &&
      (matchedFolderName || matchedFileCount > 0 || subHasMatch);

    return {
      folder: folder.folder,
      path: folder.path,
      name: folder.name,
      directFiles,
      subfolders,
      totalFileCount,
      totalSubfolderCount,
      matchedFolderName,
      matchedFileCount,
      hasFilterMatch,
    };
  }

  private matchFile(
    file: FileNode,
    criteria: FilterCriteria,
    ancestorFolderMatched: boolean,
    hasActiveFilter: boolean,
    highlightMode: boolean
  ): FilteredFileNode | null {
    if (!criteria.enabledKinds[file.kind]) {
      return null;
    }

    if (!hasActiveFilter) {
      return {
        ...file,
        matchedHeadingLines: [],
        matchedSelf: true,
        isFilterMatch: false,
      };
    }

    const unmatchedResult = (): FilteredFileNode | null =>
      highlightMode
        ? {
            ...file,
            matchedHeadingLines: [],
            matchedSelf: false,
            isFilterMatch: false,
          }
        : null;

    const selectedTag = criteria.selectedTag.trim();
    if (selectedTag) {
      const hasTag = file.tags.some(
        (t) => t === selectedTag || t.startsWith(`${selectedTag}/`)
      );
      if (!hasTag) return unmatchedResult();
    }

    const propKey = criteria.selectedPropertyKey.trim();
    const propVal = criteria.selectedPropertyValue.trim();
    if (propKey) {
      const vals = file.properties[propKey];
      if (!vals || vals.length === 0) return unmatchedResult();
      if (propVal && !vals.includes(propVal)) return unmatchedResult();
    }

    const query = criteria.query.trim();
    if (!query) {
      return {
        ...file,
        matchedHeadingLines: [],
        matchedSelf: true,
        isFilterMatch: true,
      };
    }

    const matchedSelf =
      ancestorFolderMatched ||
      this.matcher.matches(file.displayName, query) ||
      file.tags.some((t) => this.matcher.matches(t, query)) ||
      Object.entries(file.properties).some(
        ([k, vs]) =>
          this.matcher.matches(k, query) ||
          vs.some((v) => this.matcher.matches(v, query))
      );

    const matchedHeadingLines: number[] = [];
    for (const h of file.headings) {
      if (this.matcher.matches(h.heading, query)) {
        matchedHeadingLines.push(h.line);
      }
    }

    if (!matchedSelf && matchedHeadingLines.length === 0) {
      return unmatchedResult();
    }

    return {
      ...file,
      matchedHeadingLines,
      matchedSelf,
      isFilterMatch: true,
    };
  }

  public collectTags(
    folder: FolderNode,
    enabledKinds: FilterCriteria["enabledKinds"]
  ): TagCountItem[] {
    const counter = new Map<string, number>();

    const walk = (node: FolderNode) => {
      for (const file of node.directFiles) {
        if (!enabledKinds[file.kind]) continue;
        for (const tag of file.tags) {
          counter.set(tag, (counter.get(tag) ?? 0) + 1);
        }
      }
      for (const sub of node.subfolders) {
        walk(sub);
      }
    };

    walk(folder);

    return Array.from(counter.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        return compareNatural(a.tag, b.tag);
      });
  }

  public collectProperties(
    folder: FolderNode,
    enabledKinds: FilterCriteria["enabledKinds"]
  ): PropertyOptionGroup[] {
    const propMap = new Map<string, Map<string, number>>();
    const propTotals = new Map<string, number>();

    const walk = (node: FolderNode) => {
      for (const file of node.directFiles) {
        if (!enabledKinds[file.kind]) continue;
        for (const [key, values] of Object.entries(file.properties)) {
          propTotals.set(key, (propTotals.get(key) ?? 0) + 1);
          let valCounter = propMap.get(key);
          if (!valCounter) {
            valCounter = new Map<string, number>();
            propMap.set(key, valCounter);
          }
          for (const val of values) {
            valCounter.set(val, (valCounter.get(val) ?? 0) + 1);
          }
        }
      }
      for (const sub of node.subfolders) {
        walk(sub);
      }
    };

    walk(folder);

    return Array.from(propMap.entries())
      .map(([key, valCounter]) => ({
        key,
        totalCount: propTotals.get(key) ?? 0,
        values: Array.from(valCounter.entries())
          .map(([value, count]) => ({ value, count }))
          .sort((a, b) => {
            if (b.count !== a.count) return b.count - a.count;
            return compareNatural(a.value, b.value);
          }),
      }))
      .sort((a, b) => {
        if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
        return compareNatural(a.key, b.key);
      });
  }
}
