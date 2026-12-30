// 最後更新：2026-12-30 13:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：全部都留著，輸出視窗才能照實說有幾處
// 把聲音體檢接到 App 的狀態上：拿本機分析與目前的剪輯，回一份清單給輸出視窗和 AI 用。
//
// 掃描本身是純函式（analysis/audioQc.ts）。這裡只負責「找到資料」與「快取結果」——
// 一次掃描要走過 57 分鐘 × 200 個桶 = 68 萬個桶，開一次輸出對話框掃一次還行，
// 但輸出對話框每改一個欄位就重算一次 preflight，那就會變成每次打字都掃一遍。
import { DEFAULT_QC, scanAudio, worstOf, type QcFinding } from "../analysis/audioQc";
import { useTranscript } from "../store/transcript";
import { derivedOf } from "../tracks/current";

export interface QcResult {
  /** 全部，依來源時間排。 */
  all: QcFinding[];
  /** 每一種只留最嚴重的幾筆。 */
  findings: QcFinding[];
}

const cache = new Map<string, { key: unknown[]; value: QcResult | null }>();

function sameKey(a: unknown[], b: unknown[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * 這一集的聲音體檢。沒有本機分析就回 null ——
 * **null 不等於「乾淨」**，呼叫端要能分辨「沒檢查」與「檢查過沒問題」。
 */
export function qcFor(mediaId: string | null | undefined): QcResult | null {
  if (!mediaId) return null;
  const local = useTranscript.getState().local[mediaId];
  if (!local) return null;
  const d = derivedOf(mediaId);
  const keeps = d.keeps.map((k) => ({ startMs: k.srcStartMs, endMs: k.srcEndMs }));

  const key = [local, d];
  const hit = cache.get(mediaId);
  if (hit && sameKey(hit.key, key)) return hit.value;

  const all = scanAudio(local, keeps, { ...DEFAULT_QC, maxPerKind: Infinity });
  const value: QcResult = { all, findings: worstOf(all) };
  cache.set(mediaId, { key, value });
  return value;
}

export function clearQcCache(mediaId?: string): void {
  if (mediaId) cache.delete(mediaId);
  else cache.clear();
}
