// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間改成剪完之後的時間
import type { Sentence, Word } from "../analysis/types";
import type { Speaker } from "../analysis/speakers";

export interface RowProps {
  /** 量高度用（虛擬清單）。每次繪製都是新的函式，所以**不比較**它。 */
  rowRef?: (el: HTMLElement | null) => void;
  sentence: Sentence;
  /** 這一句在剪完之後的哪裡。 */
  atMs: number;
  words: Word[];
  activeWordId: number;
  isActive: boolean;
  /** 剪掉的字。 */
  cutWordIds: Set<number>;
  selection: { startMs: number; endMs: number } | null;
  onWordClick: (wordId: number, shift: boolean) => void;
  onWordToggle: (wordId: number) => void;
  onWordMenu: (wordId: number, x: number, y: number) => void;
  onSentenceClick: (s: Sentence) => void;
  hitWordIds?: Set<number>;
  activeHitWordIds?: Set<number>;
  speaker?: Speaker | null;
  showSpeakerName?: boolean;
}

/**
 * 只比**這一列真的會用到的東西**。
 *
 * 預設的淺比較看的是 `cutWordIds` 這種**整份逐字稿共用**的物件 ——
 * 只要剪了一刀，它就換了識別，於是上千列全部重繪。
 * 但一列只關心自己那十個字，其餘的變動與它無關。
 */
export function sameRow(a: RowProps, b: RowProps): boolean {
  if (
    a.sentence !== b.sentence ||
    a.words !== b.words ||
    Math.floor(a.atMs / 1000) !== Math.floor(b.atMs / 1000) ||
    a.isActive !== b.isActive ||
    a.activeWordId !== b.activeWordId ||
    a.speaker !== b.speaker ||
    a.showSpeakerName !== b.showSpeakerName ||
    a.onWordClick !== b.onWordClick ||
    a.onWordToggle !== b.onWordToggle ||
    a.onWordMenu !== b.onWordMenu ||
    a.onSentenceClick !== b.onSentenceClick
  ) {
    return false;
  }
  // 選取範圍：只有**與這一句重疊**時才影響這一列（拖選取時其餘的列不必重繪）
  const overlaps = (sel: RowProps["selection"]) => !!sel && sel.startMs < a.sentence.endMs && sel.endMs > a.sentence.startMs;
  if (overlaps(a.selection) !== overlaps(b.selection)) return false;
  if (overlaps(a.selection) && a.selection !== b.selection) return false;

  for (const id of a.sentence.wordIds) {
    if (a.cutWordIds.has(id) !== b.cutWordIds.has(id)) return false;
    if (!!a.hitWordIds?.has(id) !== !!b.hitWordIds?.has(id)) return false;
    if (!!a.activeHitWordIds?.has(id) !== !!b.activeHitWordIds?.has(id)) return false;
  }
  return true;
}
