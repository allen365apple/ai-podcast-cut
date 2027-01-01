// 最後更新：2027-01-02 04:41（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：說明卡放在亮起來的東西旁邊哪裡（純函式）

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
export type Side = "top" | "bottom" | "left" | "right";
export interface Spot {
  left: number;
  top: number;
  side: Side;
  /** 箭頭在那一邊的第幾個像素。 */
  arrow: number;
}

const GAP = 14;
const EDGE = 8;
/** 上面那一條留給膠囊。 */
const TOP = 44;
const ARROW = 18;
const fit = (v: number, min: number, max: number) => Math.max(min, Math.min(Math.max(min, max), v));

/** 照想要的那一邊放；放不下就換對面，再不行就換空間最大的那一邊，最後壓在裡面的角落。 */
export function placeCard(at: Box, card: { width: number; height: number }, view: { width: number; height: number }, want: Side): Spot {
  const room: Record<Side, number> = {
    top: at.top - TOP - GAP - card.height,
    bottom: view.height - EDGE - (at.top + at.height) - GAP - card.height,
    left: at.left - EDGE - GAP - card.width,
    right: view.width - EDGE - (at.left + at.width) - GAP - card.width,
  };
  const other: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
  const order: Side[] = [want, other[want], ...(["bottom", "right", "left", "top"] as Side[]).filter((s) => s !== want && s !== other[want])];
  const side = order.find((s) => room[s] >= 0) ?? order.reduce((a, b) => (room[b] > room[a] ? b : a));
  const tall = side === "left" || side === "right";
  const cx = at.left + at.width / 2;
  const cy = at.top + at.height / 2;
  const left = tall ? (side === "left" ? at.left - GAP - card.width : at.left + at.width + GAP) : cx - card.width / 2;
  const top = tall ? cy - card.height / 2 : side === "top" ? at.top - GAP - card.height : at.top + at.height + GAP;
  const x = fit(left, EDGE, view.width - EDGE - card.width);
  const y = fit(top, TOP, view.height - EDGE - card.height);
  return { left: x, top: y, side, arrow: tall ? fit(cy - y, ARROW, card.height - ARROW) : fit(cx - x, ARROW, card.width - ARROW) };
}
