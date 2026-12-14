import { normalizeFolderPath } from "./sort-utils";

export type FocusChangeSource = "explorer" | "content-map" | "external";

export interface FocusChangeEvent {
  path: string;
  source: FocusChangeSource;
}

type FocusListener = (event: FocusChangeEvent) => void;

/**
 * 轻度耦合的焦点状态桥接器：
 * Folder Focus 模块与 Vault-Lens 内容地图视图互不直接依赖对方内部实现，
 * 仅通过此桥接器同步当前聚焦目录路径，并内置去重防止双向死循环。
 */
export class FocusBridge {
  private currentPath = "";
  private listeners = new Set<FocusListener>();

  public getCurrentPath(): string {
    return this.currentPath;
  }

  public emit(rawPath: string, source: FocusChangeSource): void {
    const normalized = normalizeFolderPath(rawPath);
    if (normalized === this.currentPath && source !== "external") {
      return;
    }
    this.currentPath = normalized;
    const evt: FocusChangeEvent = { path: normalized, source };
    for (const listener of this.listeners) {
      try {
        listener(evt);
      } catch (err) {
        console.error("[vault-lens] FocusBridge listener error:", err);
      }
    }
  }

  public subscribe(listener: FocusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public clear(): void {
    this.listeners.clear();
  }
}

