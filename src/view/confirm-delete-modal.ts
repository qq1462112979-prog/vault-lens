import { App, Modal, Notice, TFile, TFolder } from "obsidian";

export type DeleteTarget =
  | { kind: "file"; file: TFile }
  | { kind: "folder"; folder: TFolder };

interface FolderRealStats {
  subfolderCount: number;
  fileCount: number;
}

/**
 * 统计磁盘上该目录的真实后代数量（不受当前筛选条件或排除目录影响），
 * 防止筛选态下误以为目录为空而误删大量文件。
 */
function countRealFolderDescendants(folder: TFolder): FolderRealStats {
  let subfolderCount = 0;
  let fileCount = 0;

  const walk = (dir: TFolder) => {
    for (const child of dir.children) {
      if (child instanceof TFolder) {
        subfolderCount++;
        walk(child);
      } else {
        fileCount++;
      }
    }
  };

  walk(folder);
  return { subfolderCount, fileCount };
}

export class ConfirmDeleteModal extends Modal {
  private target: DeleteTarget;
  private onDeleted?: (deletedPath: string, isFolder: boolean) => void;
  private isSubmitting = false;

  constructor(
    app: App,
    target: DeleteTarget,
    onDeleted?: (deletedPath: string, isFolder: boolean) => void
  ) {
    super(app);
    this.target = target;
    this.onDeleted = onDeleted;
  }

  public onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vl-new-note-modal");

    const target = this.target;
    const isFolder = target.kind === "folder";
    const abstractFile = target.kind === "folder" ? target.folder : target.file;

    contentEl.createEl("h3", {
      text: isFolder ? "删除目录" : "删除文件",
    });

    contentEl.createDiv({
      cls: "vl-modal-folder-hint",
      text: `目标路径：${abstractFile.path}`,
    });

    if (target.kind === "folder") {
      const stats = countRealFolderDescendants(target.folder);
      if (stats.fileCount > 0 || stats.subfolderCount > 0) {
        const parts: string[] = [];
        if (stats.subfolderCount > 0) {
          parts.push(`${stats.subfolderCount} 个子目录`);
        }
        if (stats.fileCount > 0) {
          parts.push(`${stats.fileCount} 份文件`);
        }
        contentEl.createDiv({
          cls: "vl-modal-danger-note",
          text: `注意：该目录非空，将连同其下 ${parts.join("、")} 一并移入回收站。`,
        });
      }
    }

    contentEl.createDiv({
      cls: "vl-modal-trash-hint",
      text: "此操作会将目标移入回收站（遵循 Obsidian「文件与链接 → 已删除的文件」设置），不会绕过回收站永久删除。",
    });

    const footerEl = contentEl.createDiv({ cls: "vl-modal-actions" });
    const cancelBtn = footerEl.createEl("button", { text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());

    const confirmBtn = footerEl.createEl("button", {
      cls: "mod-warning",
      text: "移入回收站",
    });
    confirmBtn.addEventListener("click", () => {
      void this.confirmDelete(confirmBtn);
    });

    // 默认焦点落在「取消」，防止肌肉记忆敲回车误删文件或整个专题目录
    window.setTimeout(() => {
      cancelBtn.focus();
    }, 30);
  }

  private async confirmDelete(confirmBtn: HTMLButtonElement): Promise<void> {
    if (this.isSubmitting) return;
    this.isSubmitting = true;
    confirmBtn.disabled = true;

    const target = this.target;
    const isFolder = target.kind === "folder";
    const abstractFile = target.kind === "folder" ? target.folder : target.file;
    const deletedPath = abstractFile.path;

    try {
      await this.app.fileManager.trashFile(abstractFile);
      this.close();
      new Notice(`已移入回收站：${abstractFile.name}`);
      this.onDeleted?.(deletedPath, isFolder);
    } catch (err) {
      console.error("[vault-lens] 移入回收站失败:", err);
      new Notice("移入回收站失败，请检查文件是否被占用或权限设置");
      this.isSubmitting = false;
      confirmBtn.disabled = false;
    }
  }

  public onClose(): void {
    this.contentEl.empty();
  }
}
