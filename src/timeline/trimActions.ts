// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：選取的可以是片段，也可以是一段範圍
// 刀片與修剪的動作層：把 analysis/edl/trim.ts 的算術接到 store。
// 與 selectionActions 一樣不經 React 樹，讓快捷鍵、右鍵選單、修剪把手、MCP 工具共用同一套語意。
import { effectId } from "../analysis/effects";
import type { Edl } from "../analysis/edl/build";
import { isArrangementSeam } from "../analysis/edl/map";
import { canSplitAt } from "../analysis/edl/split";
import { planSplitRipple, planTrim, type TrimCandidate, type TrimMode, type TrimSide } from "../analysis/edl/trim";
import { edlFor } from "../pipeline/rules";
import { useDecisions } from "../store/decisions";
import { useProject } from "../store/project";
import { activeRange, useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { formatMs } from "../time";
import { cutWordIds } from "../analysis/cuts";
import { clearSelection } from "./selectionActions";

function mediaCtx() {
  const mediaId = useProject.getState().activeMediaId;
  if (!mediaId) return null;
  const media = useProject.getState().media.find((m) => m.id === mediaId);
  const transcript = useTranscript.getState().byMedia[mediaId] ?? null;
  const durationMs = media?.probe?.duration_ms ?? transcript?.durationMs ?? 0;
  return { mediaId, transcript, durationMs };
}

export interface SeamInfo {
  afterKeepId: number;
  /** 前一段的出點（來源時間）。切點的接縫上與 srcAfterMs 相同。 */
  srcBeforeMs: number;
  srcAfterMs: number;
  /** 是刀片切點造成的接縫（沒有東西被剪掉）。 */
  splitId?: string;
  /** 這一刀插了多長的留白。 */
  gapMs: number;
  kind: "crossfade" | "gap" | "seam";
  /**
   * 編排（剪下貼上 / 搬移）造成的接縫，不是剪除。
   *
   * 這種接縫**不能修剪**：兩邊來自來源的兩個地方，中間沒有被剪掉的東西。
   * 見 `isArrangementSeam`。
   */
  rearranged: boolean;
}

/** 目前 EDL 的所有接縫（時間軸畫把手、[ ] 巡覽、修剪都用這份）。 */
export function seamsOfEdl(edl: Edl | null): SeamInfo[] {
  if (!edl) return [];
  const out: SeamInfo[] = [];
  for (let i = 0; i + 1 < edl.keeps.length; i++) {
    const k = edl.keeps[i];
    const next = edl.keeps[i + 1];
    const j = edl.joins.find((x) => x.afterKeepId === k.id);
    out.push({
      afterKeepId: k.id,
      srcBeforeMs: k.srcEndMs,
      srcAfterMs: next.srcStartMs,
      splitId: j?.splitId,
      gapMs: j?.kind === "gap" ? j.ms : 0,
      kind: j?.kind ?? "crossfade",
      rearranged: isArrangementSeam(k, next),
    });
  }
  return out;
}

export function currentEdl(): Edl | null {
  const mediaId = useProject.getState().activeMediaId;
  return mediaId ? edlFor(mediaId) : null;
}

/**
 * 在來源時間 at 切一刀，這裡就變成兩個片段。已經切過就當作成功；
 * 切不了（離邊緣太近、或在剪掉的範圍裡）回 false。
 */
export function bladeAt(at: number): boolean {
  const c = mediaCtx();
  if (!c) return false;
  const ms = Math.round(at);
  if (!(useDecisions.getState().splits[c.mediaId] ?? []).some((s) => Math.abs(s.ms - ms) <= 20)) {
    const edl = currentEdl();
    if (edl && !canSplitAt(edl.keeps, ms, 80)) return false;
    useDecisions.getState().toggleSplit(c.mediaId, ms);
  }
  // 原本選著的片段現在是兩段：不清掉的話，接著按 Delete 會兩段一起不見
  useTimeline.getState().setClips([]);
  return true;
}

/**
 * 提起（lift）：不關洞，把選取換成靜音。
 *
 * 跟「剪掉」的差別是時間感 —— 咳嗽、關門聲拿掉之後，講者的節奏還在原來的位置。
 * 剪掉會讓後面整串往前跑，配樂與影片對點就全歪了。
 */
export function liftSelection(): string | null {
  const c = mediaCtx();
  const sel = activeRange();
  if (!c || !sel) return null;
  const id = effectId("mute", sel.startMs, sel.endMs);
  useDecisions.getState().addEffect(c.mediaId, { id, kind: "mute", startMs: sel.startMs, endMs: sel.endMs });
  clearSelection();
  return id;
}

/**
 * 修剪一個接縫。deltaMs 是「拖了多遠」，一次拖曳只呼叫一次（不要每個 mousemove 都叫，
 * 那會在 undo 歷史裡塞滿幾百筆）。回傳有沒有真的改到東西。
 */
export function trimSeam(afterKeepId: number, deltaMs: number, mode: TrimMode, side: TrimSide): boolean {
  const c = mediaCtx();
  if (!c || !deltaMs) return false;
  const edl = currentEdl();
  const seam = seamsOfEdl(edl).find((s) => s.afterKeepId === afterKeepId);
  if (!edl || !seam) return false;
  // 編排接縫（貼上 / 搬移）不能修剪：兩邊來自來源的兩個地方，中間沒有被剪掉的東西。
  // 硬做的話下面找剪除區那一行會因為 srcAfterMs < srcBeforeMs 而恆真，
  // 於是改到一個完全不相干的候選 —— 使用者拖了一下接縫，別的地方安靜地變了。
  if (seam.rearranged) return false;
  // 邊界不是「整個檔案」，是**左右兩段剪除區之間**。
  //
  // 捲動修剪唯一的存在理由是「成品總長不變」，但捲進隔壁那一段的話 buildEdl 會把
  // 兩段合併，合併後的總剪除量就不等於原本兩段相加。實測：兩段各 500 ms、中間留
  // 500 ms，往左捲 800 ms 之後成品從 18952 變成 19276 —— 使用者只是捲一刀，
  // 整集長了 324 ms。漣漪也一樣（往外吃到隔壁就會合併）。
  //
  // 邊界改成相鄰剪除區的內緣，兩種模式都自然被夾住。
  const sortedRemovals = edl.removals.slice().sort((a, b) => a.startMs - b.startMs);
  const here = sortedRemovals.findIndex((r) => r.startMs <= seam.srcBeforeMs + 1 && r.endMs >= seam.srcAfterMs - 1);
  const bounds = {
    minMs: here > 0 ? sortedRemovals[here - 1].endMs : 0,
    maxMs: here >= 0 && here + 1 < sortedRemovals.length ? sortedRemovals[here + 1].startMs : c.durationMs,
  };
  const d = useDecisions.getState();

  // 切點的接縫：那裡還沒有剪除區
  if (seam.splitId) {
    if (mode === "roll") {
      d.moveSplit(c.mediaId, seam.splitId, useTimeline.getState().snapMs(seam.srcBeforeMs + deltaMs));
      return true;
    }
    const r = planSplitRipple(seam.srcBeforeMs, deltaMs, side, bounds);
    if (!r) return false;
    d.addManualCut(c.mediaId, r.startMs, r.endMs, cutWordIds(c.transcript, r), `修剪接縫 ${formatMs(seam.srcBeforeMs, { millis: false })}`);
    return true;
  }

  // 一般接縫：改造成它的那段剪除區（可能是好幾個候選合併出來的）
  const removal = here >= 0 ? sortedRemovals[here] : undefined;
  const ids = new Set(removal?.candidateIds ?? []);
  const cands: TrimCandidate[] = (d.candidates[c.mediaId] ?? []).filter((x) => ids.has(x.id)).map((x) => ({ id: x.id, startMs: x.startMs, endMs: x.endMs }));
  const next = planTrim(cands, deltaMs, mode, side, bounds);
  if (!next.length) return false;
  for (const n of next) d.updateCandidateRange(c.mediaId, n.id, n.startMs, n.endMs, cutWordIds(c.transcript, n));
  return true;
}

/** 在切點插入 / 移除留白（room tone）。只有切點的接縫可以 —— 一般接縫的呼吸由 breath 自動決定。 */
export function setSeamPause(afterKeepId: number, gapMs: number): boolean {
  const c = mediaCtx();
  if (!c) return false;
  const seam = seamsOfEdl(currentEdl()).find((s) => s.afterKeepId === afterKeepId);
  if (!seam?.splitId) return false;
  useDecisions.getState().setSplitGap(c.mediaId, seam.splitId, gapMs);
  return true;
}

export function removeSeamSplit(afterKeepId: number): boolean {
  const c = mediaCtx();
  if (!c) return false;
  const seam = seamsOfEdl(currentEdl()).find((s) => s.afterKeepId === afterKeepId);
  if (!seam?.splitId) return false;
  useDecisions.getState().removeSplit(c.mediaId, seam.splitId);
  return true;
}
