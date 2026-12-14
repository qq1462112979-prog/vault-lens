import { App, Modal, Notice, Setting } from "obsidian";
import { normalizeFolderPath } from "../core/sort-utils";

const INVALID_SEGMENT_CHARS = /[\\:*?"<>|]/g;

export interface NewFolderCreatedResult {
  folderPath: string;
  enterAfterCreate: boolean;
}

export class NewFolderModal extends Modal {
  private targetFolderPath: string;
  private folderName = "";
  private enterAfterCreate = false;
  private onCreated?: (result: NewFolderCreatedResult) => void;

  constructor(
    app: App,
    targetFolderPath: string,
    onCreated?: (result: NewFolderCreatedResult) => void
  ) {
    super(app);
    this.targetFolderPath = normalizeFolderPath(targetFolderPath);
    this.onCreated = onCreated;
  }

  public onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vl-new-note-modal");

    contentEl.createEl("h3", { text: "新建文件夹" });
    contentEl.createDiv({
      cls: "vl-modal-folder-hint",
      text: `父目录：${this.targetFolderPath || "全库根目录"}`,
    });

    let inputEl: HTMLInputElement | null = null;

    new Setting(contentEl).setName("文件夹名称").addText((text) => {
      text.setPlaceholder("输入文件夹名（支持 多级/子目录 写法）");
      text.onChange((val) => {
        this.folderName = val;
      });
      inputEl = text.inputEl;
      inputEl.style.width = "100%";
      inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void this.submit();
        }
      });
    });

    new Setting(contentEl)
      .setName("创建后直接钻入")
      .setDesc("勾选后将自动进入新创建的目录")
      .addToggle((toggle) => {
        toggle.setValue(this.enterAfterCreate).onChange((val) => {
          this.enterAfterCreate = val;
        });
      });

    const footerEl = contentEl.createDiv({ cls: "vl-modal-actions" });
    const cancelBtn = footerEl.createEl("button", { text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());

    const confirmBtn = footerEl.createEl("button", {
      cls: "mod-cta",
      text: "创建文件夹",
    });
    confirmBtn.addEventListener("click", () => {
      void this.submit();
    });

    window.setTimeout(() => {
      inputEl?.focus();
    }, 30);
  }

  private async submit(): Promise<void> {
    const rawSegments = this.folderName
      .replace(/\\/g, "/")
      .split("/")
      .map((seg) => seg.replace(INVALID_SEGMENT_CHARS, "").trim())
      .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..");

    if (rawSegments.length === 0) {
      new Notice("请输入有效的文件夹名称");
      return;
    }

    const relativePath = rawSegments.join("/");
    const fullPath = this.targetFolderPath
      ? `${this.targetFolderPath}/${relativePath}`
      : relativePath;

    if (this.app.vault.getAbstractFileByPath(fullPath)) {
      new Notice(`已存在同名路径：${relativePath}`);
      return;
    }

    try {
      // 逐级创建，确保多级路径（如 A/B）稳定生效
      const allParts = fullPath.split("/");
      let acc = "";
      for (const part of allParts) {
        acc = acc ? `${acc}/${part}` : part;
        if (!this.app.vault.getAbstractFileByPath(acc)) {
          await this.app.vault.createFolder(acc);
        }
      }

      this.close();
      new Notice(`已创建文件夹：${relativePath}`);
      this.onCreated?.({
        folderPath: fullPath,
        enterAfterCreate: this.enterAfterCreate,
      });
    } catch (err) {
      console.error("[vault-lens] 创建文件夹失败:", err);
      new Notice("创建文件夹失败，请检查目录权限或名称");
    }
  }

  public onClose(): void {
    this.contentEl.empty();
  }
}

