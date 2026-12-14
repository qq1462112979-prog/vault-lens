import type { CardDensity } from "../types";

export interface MasonryItem<T> {
  data: T;
  /** 预估视觉权重（约略等于卡片行数），用于首屏即平衡各列高度 */
  weight: number;
}

const MIN_COL_WIDTH: Record<CardDensity, number> = {
  compact: 255,
  normal: 315,
  wide: 390,
};

const MAX_COLUMNS: Record<CardDensity, number> = {
  compact: 5,
  normal: 4,
  wide: 3,
};

export function computeMasonryColumnCount(
  containerWidth: number,
  density: CardDensity,
  itemCount: number
): number {
  if (itemCount <= 1) return 1;
  const safeWidth = containerWidth > 120 ? containerWidth : 960;
  const gap = density === "compact" ? 14 : 18;
  const minW = MIN_COL_WIDTH[density];
  const rawCols = Math.floor((safeWidth + gap) / (minW + gap));
  const clamped = Math.max(1, Math.min(rawCols, MAX_COLUMNS[density]));
  return Math.min(clamped, itemCount);
}

/**
 * 按行优先 + 最短列平衡的瀑布流分发器：
 * - 第一行严格按 0 -> N-1 横向顺序铺开，保留 01/02/03 自然阅读顺序；
 * - 后续卡片自动填入当前累计高度最短的列，消除高低卡片造成的留白黑洞。
 */
export function renderMasonryColumns<T>(
  parentEl: HTMLElement,
  items: MasonryItem<T>[],
  colCount: number,
  density: CardDensity,
  renderItem: (colEl: HTMLElement, data: T, index: number) => void
): void {
  const wrapperEl = parentEl.createDiv({
    cls: `vl-masonry vl-density-${density}`,
  });

  const safeCols = Math.max(1, colCount);
  const columns: HTMLElement[] = [];
  const colWeights: number[] = [];

  for (let i = 0; i < safeCols; i++) {
    columns.push(wrapperEl.createDiv({ cls: "vl-masonry-col" }));
    colWeights.push(0);
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let targetCol = 0;

    if (i < safeCols) {
      targetCol = i;
    } else {
      let minWeight = colWeights[0];
      for (let c = 1; c < safeCols; c++) {
        if (colWeights[c] < minWeight) {
          minWeight = colWeights[c];
          targetCol = c;
        }
      }
    }

    renderItem(columns[targetCol], item.data, i);
    colWeights[targetCol] += Math.max(1.2, item.weight);
  }
}

