// 最後更新：2026-12-29 18:19（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：選字後的小工具列放哪裡，盡量不蓋到還沒選的字
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 離字多遠。 */
const GAP = 6;
/** 為了不蓋到字，最多挪這麼遠；再遠就看不出是哪一段的，寧可蓋到。 */
const FAR = 280;

/**
 * 選取的最後一個字附近，找一塊沒有字的地方：下面、同一行的右邊、上面、再下面兩行。
 * 都塞不下（整行整行都是字）就放在最後一個字下面。
 */
export function placeBar(o: { first: Box; last: Box; taken: readonly Box[]; view: Box; lineH: number; w: number; h: number }): { left: number; top: number } {
  const { first, last, taken, view, lineH, w, h } = o;
  const under = last.bottom + GAP;
  const spots = [
    { top: under, x: last.right - w, extra: 0 },
    { top: (last.top + last.bottom - h) / 2, x: last.right + GAP, extra: 0 },
    { top: first.top - GAP - h, x: first.left, extra: 20 },
    { top: under + lineH, x: last.right - w, extra: lineH * 2 },
    { top: under + lineH * 2, x: last.right - w, extra: lineH * 4 },
  ];
  const fit = (x: number) => Math.max(view.left, Math.min(x, view.right - w));
  let best: { left: number; top: number; cost: number } | null = null;
  for (const s of spots) {
    if (s.top < view.top || s.top + h > view.bottom) continue;
    const row = taken.filter((b) => b.top < s.top + h && b.bottom > s.top);
    for (const x of [s.x, ...row.map((b) => b.right + GAP)]) {
      const left = fit(x);
      const cost = s.extra + Math.abs(left - s.x);
      if (cost > FAR || (best && cost >= best.cost) || row.some((b) => b.left < left + w && b.right > left)) continue;
      best = { left, top: s.top, cost };
    }
  }
  if (best) return { left: best.left, top: best.top };
  // 最後一行貼著底：放到那一行上面，不然看不到
  const low = under + h > view.bottom && last.bottom <= view.bottom;
  return { left: fit(last.right - w), top: low ? last.top - GAP - h : under };
}
