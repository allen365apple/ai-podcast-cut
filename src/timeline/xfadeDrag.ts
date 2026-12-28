// 最後更新：2026-12-29 06:07（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新檔：工具列的交叉淡化圖示拖到時間軸上，兩邊靠這裡講話
// 工具列那顆交叉淡化可以拖到接點上放開。按鈕在工具列、接點在時間軸的畫布裡，
// 兩邊不是上下層的元件，所以用這個小小的傳話筒：時間軸登記「滑鼠在這裡時你會放到哪」，按鈕拖的時候問它。

export type XfadeDragPhase = "move" | "drop" | "cancel";
export interface XfadeDragPoint {
  clientX: number;
  clientY: number;
}
/** move：回這個位置放得上去嗎（順便亮出目標）。drop：回有沒有加上去。 */
export type XfadeDragTarget = (phase: XfadeDragPhase, at: XfadeDragPoint) => boolean;

let target: XfadeDragTarget | null = null;

/** 時間軸登記自己；回傳取消登記。 */
export function onXfadeDrag(fn: XfadeDragTarget): () => void {
  target = fn;
  return () => {
    if (target === fn) target = null;
  };
}

/** 按鈕拖曳時呼叫。沒有時間軸在聽就是 false。 */
export function xfadeDrag(phase: XfadeDragPhase, at: XfadeDragPoint): boolean {
  return target?.(phase, at) ?? false;
}
