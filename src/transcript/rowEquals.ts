// 最後更新：2026-12-31 05:06（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：從這裡播放用的是成品時間
import type { Word } from "../analysis/types";
import type { CutBarInfo, NudgeCut } from "./CutBar";
import { picked, type CutRun, type Marked, type Para } from "./paragraphs";

export interface FxMark {
  name: string;
  head: boolean;
}

export interface RowProps {
  /** 量高度用（虛擬清單）。每次繪製都是新的函式，所以**不比較**它。 */
  rowRef?: (el: HTMLElement | null) => void;
  para: Para;
  /** 字級（px）。變了要重畫，列高才會重量。 */
  size: number;
  /** 一行多高（px）。 */
  lineH: number;
  /** 只亮現在這句的時候，別的句子淡下去。 */
  dim: boolean;
  /** 這一段在剪完之後的哪裡。 */
  atMs: number;
  words: Word[];
  /** 正在唸的字；停著的時候是 -1。 */
  activeWordId: number;
  /** 停著的時候，播放線在這個字的前面。 */
  caretWordId: number;
  /** 剪掉的字，和其中收起來不顯示的。 */
  cutWordIds: ReadonlySet<number>;
  hidden: ReadonlySet<number>;
  /** 每一串剪掉的字，掛在它的第一個字上。 */
  marks: ReadonlyMap<number, CutRun>;
  /** 打開著的那幾串要顯示的小列，掛在第一個字上。 */
  bars: ReadonlyMap<number, CutBarInfo>;
  /** 正在聽哪一串接起來的樣子（它的第一個字）；沒有是 -1。 */
  hearingId: number;
  selection: Marked | null;
  /** 加了效果（回音、變聲…）的字 → 效果的名字；head：那一段的第一個字，名字寫在它前面。 */
  fx: ReadonlyMap<number, FxMark>;
  onParaClick: (p: Para) => void;
  /** 從這一段開始播。位置按下去才算：前面剪了一點點，這一列不會重畫。 */
  onPlayAt: (p: Para) => void;
  onCutToggle: (r: CutRun) => void;
  onCutRestore: (r: CutRun) => void;
  onCutHear: (r: CutRun) => void;
  onCutNudge: NudgeCut;
  hitWordIds?: ReadonlySet<number>;
  activeHitWordIds?: ReadonlySet<number>;
}

/**
 * 只比**這一段真的會用到的東西**。
 *
 * 預設的淺比較看的是 `cutWordIds` 這種**整份逐字稿共用**的物件 ——
 * 只要剪了一刀，它就換了識別，於是每一段全部重繪。
 * 但一段只關心自己那幾十個字，其餘的變動與它無關。
 */
export function sameRow(a: RowProps, b: RowProps): boolean {
  if (
    a.para !== b.para ||
    a.words !== b.words ||
    a.size !== b.size ||
    a.lineH !== b.lineH ||
    a.dim !== b.dim ||
    Math.floor(a.atMs / 1000) !== Math.floor(b.atMs / 1000) ||
    a.activeWordId !== b.activeWordId ||
    a.caretWordId !== b.caretWordId ||
    a.onParaClick !== b.onParaClick ||
    a.onPlayAt !== b.onPlayAt ||
    a.onCutToggle !== b.onCutToggle ||
    a.onCutRestore !== b.onCutRestore ||
    a.onCutHear !== b.onCutHear ||
    a.onCutNudge !== b.onCutNudge
  ) {
    return false;
  }
  const resel = a.selection !== b.selection;
  for (const s of a.para.sentences) {
    for (const id of s.wordIds) {
      if (a.cutWordIds.has(id) !== b.cutWordIds.has(id) || a.hidden.has(id) !== b.hidden.has(id)) return false;
      if ((a.hearingId === id) !== (b.hearingId === id)) return false;
      if (a.fx !== b.fx && (a.fx.get(id)?.name !== b.fx.get(id)?.name || a.fx.get(id)?.head !== b.fx.get(id)?.head)) return false;
      const m = a.marks.get(id);
      const n = b.marks.get(id);
      if (m?.to !== n?.to || m?.endMs !== n?.endMs) return false;
      const p = a.bars.get(id);
      const q = b.bars.get(id);
      if (!p !== !q || p?.before !== q?.before || p?.after !== q?.after || p?.nudge !== q?.nudge) return false;
      if (resel && a.words[id] && picked(a.words[id], a.selection) !== picked(a.words[id], b.selection)) return false;
      if (!!a.hitWordIds?.has(id) !== !!b.hitWordIds?.has(id)) return false;
      if (!!a.activeHitWordIds?.has(id) !== !!b.activeHitWordIds?.has(id)) return false;
    }
  }
  return true;
}
