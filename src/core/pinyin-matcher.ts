import { pinyin } from "pinyin-pro";

interface PinyinCacheEntry {
  lower: string;
  full: string;
  initials: string;
}

const MAX_CACHE_SIZE = 12000;
const CJK_REGEX = /[\u3400-\u9fff]/;

export class PinyinMatcher {
  private cache = new Map<string, PinyinCacheEntry>();

  public clearCache(): void {
    this.cache.clear();
  }

  private getEntry(text: string): PinyinCacheEntry {
    const cached = this.cache.get(text);
    if (cached) return cached;

    const lower = text.toLowerCase();
    let full = lower;
    let initials = lower;

    if (CJK_REGEX.test(text)) {
      try {
        full = pinyin(text, {
          toneType: "none",
          type: "string",
          separator: "",
          nonZh: "consecutive",
        })
          .toLowerCase()
          .replace(/\s+/g, "");

        initials = pinyin(text, {
          pattern: "first",
          toneType: "none",
          type: "string",
          separator: "",
          nonZh: "consecutive",
        })
          .toLowerCase()
          .replace(/\s+/g, "");
      } catch {
        // 极端字符异常时回退原文匹配，不阻断视图渲染
        full = lower;
        initials = lower;
      }
    }

    if (this.cache.size >= MAX_CACHE_SIZE) {
      this.cache.clear();
    }

    const entry: PinyinCacheEntry = { lower, full, initials };
    this.cache.set(text, entry);
    return entry;
  }

  /**
   * 支持空格分词的 AND 模糊匹配：每个词段命中原文、全拼或拼音首字母即视为匹配。
   */
  public matches(text: string, query: string): boolean {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return true;
    if (!text) return false;

    const tokens = trimmed.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return true;

    const entry = this.getEntry(text);
    const compactLower = entry.lower.replace(/\s+/g, "");

    for (const token of tokens) {
      const hit =
        entry.lower.includes(token) ||
        compactLower.includes(token) ||
        entry.full.includes(token) ||
        entry.initials.includes(token);
      if (!hit) return false;
    }

    return true;
  }
}

