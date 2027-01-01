// 最後更新：2026-12-31 08:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：破音只剪掉開頭、後半還在的也算
// 把聲音體檢接到 App 的狀態上：拿本機分析、目前的剪輯和聲音設定，回一份清單給輸出視窗和 AI 用。
//
// 掃描本身是純函式（analysis/audioQc.ts、analysis/loudness/heard.ts）。這裡只負責「找到資料」與「快取結果」——
// 一次掃描要走過 57 分鐘 × 200 個桶 = 68 萬個桶，開一次輸出對話框掃一次還行，
// 但輸出對話框每改一個欄位就重算一次 preflight，那就會變成每次打字都掃一遍。
import { DEFAULT_QC, findLevelJumps, scanAudio, worstOf, type QcFinding } from "../analysis/audioQc";
import { heardOf, type HeardSettings } from "../analysis/loudness/heard";
import { mixFor } from "../engine/input";
import { channelsOf, levelOf, targetOf } from "../sound/live";
import { START } from "../sound/spec";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { derivedOf } from "../tracks/current";
import { clipsOf, useClips, type Clips, type ClipState } from "./clips";

/** 這次輸出會怎麼處理，跟專案不一樣的才給。 */
export interface QcOutput {
  leveling?: boolean;
  targetLufs?: number;
  /** 寧可小聲也不壓縮。 */
  preserveDynamics?: boolean;
}

export interface QcResult {
  /** 全部。位置用 preflight.ts 的 spotMs 問。 */
  all: QcFinding[];
  /** 每一種只留最嚴重的幾筆。 */
  findings: QcFinding[];
  /** 忽大忽小查得出來嗎：混音裡有別的錄音還沒分析完就不行，清單裡不會有這一種。 */
  levels: boolean;
  /** 破音查到哪了；不是 ok 就不能說沒有破音。 */
  clips: ClipState;
}

/** 記住上一次的答案：要看的東西都沒變就不重算。 */
function remember<T>() {
  let hit: { key: unknown[]; value: T } | null = null;
  return (key: unknown[], make: () => T): T => {
    if (!hit || hit.key.length !== key.length || !hit.key.every((x, i) => x === key[i])) hit = { key, value: make() };
    return hit.value;
  };
}
const scans = remember<QcFinding[]>();
const clipped = remember<Clips>();
const jumps = remember<QcFinding[] | null>();
const results = remember<QcResult>();
const all = { ...DEFAULT_QC, maxPerKind: Infinity };

/** 成品裡忽大忽小的地方；有錄音還沒分析完回 null。 */
function jumpsOf(mediaId: string, o: QcOutput): QcFinding[] | null {
  const { media, leveling } = useProject.getState();
  const { local, byMedia } = useTranscript.getState();
  const { stems, sounds } = useEdits.getState();
  const d = derivedOf(mediaId);
  const s = sounds[mediaId] ?? START;
  const [level, target, gentle] = [o.leveling ?? leveling, o.targetLufs ?? targetOf(), !!o.preserveDynamics];
  return jumps([mediaId, d, media, local, byMedia, stems, s, level, target, gentle], () => {
    const files = new Map(media.map((m) => [m.path, m]));
    const settings: HeardSettings = {
      channels: channelsOf(mediaId),
      level: level ? levelOf(mediaId) : [],
      comp: s.comp.on && s.comp.ratio > 1 ? s.comp : null,
      denoiseDb: s.denoise.on ? s.denoise.db : 0,
      gain: s.gainDb ?? { target, gentle },
      ceilingDb: s.ceilingDb,
    };
    const heard = heardOf(
      mixFor(mediaId),
      (path) => {
        const m = files.get(path);
        const a = m && local[m.id];
        return a && { a, channels: m.probe?.audio?.channels ?? 1 };
      },
      d.outMs,
      settings,
    );
    return heard && findLevelJumps(heard, all);
  });
}

/**
 * 這一集的聲音體檢。沒有本機分析就回 null ——
 * **null 不等於「乾淨」**，呼叫端要能分辨「沒檢查」與「檢查過沒問題」。
 */
export function qcFor(mediaId: string | null | undefined, output: QcOutput = {}): QcResult | null {
  if (!mediaId) return null;
  const local = useTranscript.getState().local[mediaId];
  if (!local) return null;
  const d = derivedOf(mediaId);
  const scan = scans([local, d], () => scanAudio(local, d.keeps.map((k) => ({ startMs: k.srcStartMs, endMs: k.srcEndMs })), all));
  const found = jumpsOf(mediaId, output);
  const { raw, wet } = useClips.getState();
  const inKeeps = (startMs: number, endMs: number) => d.keeps.some((k) => endMs > k.srcStartMs && startMs < k.srcEndMs);
  const clips = clipped([mediaId, d, raw, wet, useEdits.getState().effects[mediaId], useProject.getState().media], () => clipsOf(mediaId, inKeeps));
  return results([scan, found, clips], () => {
    const list = [...clips.findings, ...scan, ...(found ?? [])];
    return { all: list, findings: worstOf(list), levels: found !== null, clips: clips.state };
  });
}
