import { App, Modal, Notice, Setting } from "obsidian";
import { normalizeFolderPath } from "../core/sort-utils";

const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/g;

export class NewNoteModal extends Modal {
  private targetFolderPath: string;
  private noteTitle = "";
  private onCreated?: (filePath: string) => void;

  constructor(
    app: App,
    targetFolderPath: string,
    onCreated?: (filePath: string) => void
  ) {
    super(app);
    this.targetFolderPath = normalizeFolderPath(targetFolderPath);
    this.onCreated = onCreated;
  }

  public onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vl-new-note-modal");

    contentEl.createEl("h3", { text: "新建笔记" });
    contentEl.createDiv({
      cls: "vl-modal-folder-hint",
      text: `目标目录：${this.targetFolderPath || "全库根目录"}`,
    });

    let inputEl: HTMLInputElement | null = null;

    new Setting(contentEl).setName("笔记名称").addText((text) => {
      text.setPlaceholder("输入笔记标题（自动补全 .md）");
      text.onChange((val) => {
        this.noteTitle = val;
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

    const footerEl = contentEl.createDiv({ cls: "vl-modal-actions" });
    const cancelBtn = footerEl.createEl("button", { text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());

    const confirmBtn = footerEl.createEl("button", {
      cls: "mod-cta",
      text: "创建并打开",
    });
    confirmBtn.addEventListener("click", () => {
      void this.submit();
    });

    window.setTimeout(() => {
      inputEl?.focus();
    }, 30);
  }

  private async submit(): Promise<void> {
    const raw = this.noteTitle.trim().replace(/\.md$/i, "");
    const sanitized = raw.replace(INVALID_FILENAME_CHARS, "").trim();

    if (!sanitized) {
      new Notice("请输入有效的笔记名称");
      return;
    }

    const fullPath = this.targetFolderPath
      ? `${this.targetFolderPath}/${sanitized}.md`
      : `${sanitized}.md`;

    if (this.app.vault.getAbstractFileByPath(fullPath)) {
      new Notice(`已存在同名文件：${sanitized}.md`);
      return;
    }

    try {
      const created = await this.app.vault.create(fullPath, `# ${sanitized}\n\n`);
      this.close();
      await this.app.workspace.openLinkText(created.path, "", true);
      this.onCreated?.(created.path);
    } catch (err) {
      console.error("[vault-lens] 创建笔记失败:", err);
      new Notice("创建笔记失败，请检查目录权限或文件名");
    }
  }

  public onClose(): void {
    this.contentEl.empty();
  }
}

