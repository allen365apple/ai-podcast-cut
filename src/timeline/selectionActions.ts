// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：選取的可以是片段，也可以是一段範圍
// 時間選取（拖選波形 / 逐字稿 Shift+點）的動作：剪掉、只保留、預聽、清除。
// 不經 React 樹直接操作 store，讓快捷鍵、浮動動作列、MCP 工具都能共用同一套語意。
import { effectId, type EffectKind, type FadeShape } from "../analysis/effects";
import { activeCuts, baseOf, closeGap, coverage, cutWordIds, planCuts, planRestore, type CutRange, type NewCut } from "../analysis/cuts";
import { joinedCut, type JoinPlan } from "../analysis/join";
import type { Candidate, Transcript } from "../analysis/types";
import { playRange } from "../preview/playerRef";
import { useDecisions } from "../store/decisions";
import { useProject } from "../store/project";
import { activeRange, useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { formatMs } from "../time";

/** 與 [startMs, endMs] 重疊的字 id（沒有逐字稿回空陣列）。 */
export function wordIdsInRange(transcript: Transcript | null | undefined, startMs: number, endMs: number): number[] {
  if (!transcript) return [];
  const out: number[] = [];
  for (const w of transcript.words) {
    if (w.startMs >= endMs) break;
    if (w.endMs > startMs) out.push(w.id);
  }
  return out;
}

function ctx() {
  const mediaId = useProject.getState().activeMediaId;
  const sel = activeRange();
  if (!mediaId || !sel) return null;
  return { mediaId, sel, transcript: useTranscript.getState().byMedia[mediaId] ?? null };
}

const label = (r: CutRange) => `手動剪除 ${formatMs(r.startMs, { millis: false })}–${formatMs(r.endMs, { millis: false })}`;

/** 這個媒體目前的手動剪除。 */
export function cutsOf(mediaId: string): Candidate[] {
  const d = useDecisions.getState();
  return activeCuts(d.candidates[mediaId] ?? [], d.decisions[mediaId] ?? {});
}

export function toCut(transcript: Transcript | null, { startMs, endMs, join }: NewCut) {
  const r = { startMs: Math.round(startMs), endMs: Math.round(endMs) };
  const wordIds = cutWordIds(transcript, r);
  const sentenceId = wordIds.length ? (transcript?.sentences.find((s) => s.wordIds.includes(wordIds[0]))?.id ?? -1) : -1;
  return { ...r, wordIds, sentenceId, reason: label(r), ...(join ? { meta: { join } } : {}) };
}

/** 剪掉幾段（一筆 undo）。回傳有沒有真的剪到；本來就都剪掉了回 false。 */
export function cutRanges(mediaId: string, ranges: CutRange[], undoLabel = "剪掉"): boolean {
  const p = planCuts(cutsOf(mediaId), ranges);
  if (!p.add.length) return false;
  const transcript = useTranscript.getState().byMedia[mediaId] ?? null;
  useDecisions.getState().editCuts(mediaId, p.removeIds, p.add.map((r) => toCut(transcript, r)), undoLabel);
  return true;
}

/** 把一段放回來（一筆 undo）。那裡沒有剪過回 false。 */
export function restoreRange(mediaId: string, range: CutRange): boolean {
  const p = planRestore(cutsOf(mediaId), range);
  if (!p) return false;
  const transcript = useTranscript.getState().byMedia[mediaId] ?? null;
  useDecisions.getState().editCuts(mediaId, p.removeIds, p.add.map((r) => toCut(transcript, r)), "放回來");
  return true;
}

/** 套用 AI 找到的接點（一筆 undo）。旁邊零星刪掉的字不動。 */
export function applyJoin(mediaId: string, cut: Candidate, plan: JoinPlan): void {
  const transcript = useTranscript.getState().byMedia[mediaId] ?? null;
  useDecisions.getState().editCuts(mediaId, [cut.id], [toCut(transcript, joinedCut(cut, plan))], "接順");
}

/** 回到接順之前的範圍。 */
export function revertJoin(mediaId: string, cut: Candidate): void {
  const transcript = useTranscript.getState().byMedia[mediaId] ?? null;
  useDecisions.getState().editCuts(mediaId, [cut.id], [toCut(transcript, baseOf(cut))], "還原接點");
}

/** 把目前選取剪掉。沒有選取、或整段都已經剪掉了回 false。 */
export function cutSelection(): boolean {
  const c = ctx();
  if (!c) return false;
  const { mediaId, sel, transcript } = c;
  const done = cutRanges(mediaId, [sel.words ? closeGap(transcript, cutsOf(mediaId), sel) : sel]);
  useTimeline.getState().setSelection(null);
  return done;
}

/** 逐字稿雙擊一個字：沒剪就剪掉，剪掉的就把那一整段放回來。 */
export function toggleWord(mediaId: string, word: CutRange): void {
  const cuts = cutsOf(mediaId);
  const hit = cuts.find((c) => coverage([c], word) >= 0.5);
  if (hit) useDecisions.getState().editCuts(mediaId, [hit.id], [], "放回來");
  else cutRanges(mediaId, [closeGap(useTranscript.getState().byMedia[mediaId] ?? null, cuts, word)]);
  useTimeline.getState().setSelection(null);
}

/** 選取範圍裡有剪掉的東西嗎。 */
export function selectionHasCut(): boolean {
  const c = ctx();
  return !!c && coverage(cutsOf(c.mediaId), c.sel) > 0;
}

/** 把選取裡剪掉的放回來；沒有選取時放回選到的那一段剪除。 */
export function restoreSelection(): boolean {
  const c = ctx();
  if (c) {
    const done = restoreRange(c.mediaId, c.sel);
    if (done) useTimeline.getState().setSelection(null);
    return done;
  }
  const mediaId = useProject.getState().activeMediaId;
  const cut = mediaId ? cutsOf(mediaId).find((x) => useDecisions.getState().selectedIds.includes(x.id)) : undefined;
  if (!mediaId || !cut) return false;
  useDecisions.getState().editCuts(mediaId, [cut.id], [], "放回來");
  return true;
}

/** 只保留選取：頭尾都剪掉（短於 200 ms 的頭尾略過），一筆 undo。回傳剪了幾段。 */
export function keepOnlySelection(): number {
  const c = ctx();
  if (!c) return 0;
  const { mediaId, sel, transcript } = c;
  const media = useProject.getState().media.find((m) => m.id === mediaId);
  const dur = media?.probe?.duration_ms ?? transcript?.durationMs ?? 0;
  const parts = [{ startMs: 0, endMs: sel.startMs }, { startMs: sel.endMs, endMs: dur }].filter((r) => r.endMs - r.startMs > 200);
  cutRanges(mediaId, parts, "只保留選取");
  useTimeline.getState().setSelection(null);
  return parts.length;
}

/** 聽選取範圍（剪完的樣子）。 */
export function previewSelection(): boolean {
  const c = ctx();
  if (!c) return false;
  playRange(c.sel.startMs, c.sel.endMs, { skip: true });
  return true;
}

export function clearSelection(): void {
  const tl = useTimeline.getState();
  tl.setSelection(null);
  tl.setClips([]);
}

/** 對目前選取加效果（靜音 / 淡入 / 淡出 / 增益 dB / 反相；淡入淡出可帶曲線）。 */
export function addEffectOnSelection(kind: EffectKind, db?: number, shape?: FadeShape): string | null {
  const c = ctx();
  if (!c) return null;
  const shapeParams = shape && shape !== "linear" ? { shape: shape === "equal_power" ? 1 : 2 } : undefined;
  const id = effectId(kind, c.sel.startMs, c.sel.endMs, db, shapeParams);
  useDecisions.getState().addEffect(c.mediaId, { id, kind, startMs: c.sel.startMs, endMs: c.sel.endMs, ...(db != null ? { db } : {}), ...(shape ? { shape } : {}) });
  return id;
}

export function updateEffectRange(id: string, startMs: number, endMs: number): void {
  const mediaId = useProject.getState().activeMediaId;
  if (!mediaId) return;
  const s = Math.round(Math.min(startMs, endMs));
  const e = Math.round(Math.max(startMs, endMs));
  if (e - s < 20) return;
  useDecisions.getState().updateEffect(mediaId, id, { startMs: s, endMs: e });
}

export function removeEffect(id: string): void {
  const mediaId = useProject.getState().activeMediaId;
  if (mediaId) useDecisions.getState().removeEffect(mediaId, id);
}

/** 拉候選邊界後：更新時間範圍與覆蓋的字。 */
export function applyCandidateRange(id: string, startMs: number, endMs: number): void {
  const mediaId = useProject.getState().activeMediaId;
  if (!mediaId) return;
  const transcript = useTranscript.getState().byMedia[mediaId] ?? null;
  useDecisions.getState().updateCandidateRange(mediaId, id, startMs, endMs, cutWordIds(transcript, { startMs, endMs }));
}
