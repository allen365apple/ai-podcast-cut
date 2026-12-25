// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：輸出改成照片段清單混音
// 輸出：時間軸 → 混音清單 → Rust（混音、修聲、響度、編碼）；進度與完成由事件回報。
import { listen } from "@tauri-apps/api/event";
import { isCleanupActive, type CleanupSpec } from "../analysis/cleanup";
import type { CutRange } from "../analysis/cuts";
import type { AudioEffect } from "../analysis/effects";
import type { BitDepth, RenderFormat } from "../analysis/formats";
import { fxRegionsToOut, type FxRegion } from "../analysis/fx/regions";
import { TRUE_PEAK_DBTP } from "../analysis/loudness/compliance";
import { levelPoints, planLevels, type UnitGain } from "../analysis/loudness/plan";
import { api, type LoudnormStats, type RenderDone, type RenderPlan, type RenderProgress } from "../api";
import { mixInputOf } from "../engine/input";
import { FRAMES_PER_MS, mixOf, sliceMix } from "../engine/mix";
import { t } from "../i18n";
import { useCleanup } from "../store/cleanup";
import { useEdits } from "../store/edits";
import { newJobId, useJobs } from "../store/jobs";
import { useProject, type MediaItem } from "../store/project";
import { useTranscript } from "../store/transcript";
import { sourceMs, timelineOf } from "../tracks/current";
import { derive, type Keep } from "../tracks/derive";
import type { Timeline, Track } from "../tracks/model";
import { toast } from "../ui";

export type { RenderFormat };

export interface RenderOptions {
  format: RenderFormat;
  outPath: string;
  /** 逐段音量平衡。 */
  leveling: boolean;
  targetLufs: number;
  /** 試聽用：跳過響度的兩趟，其他一樣。 */
  preview?: boolean;
  /** 只要這幾條軌（分軌輸出）。 */
  only?: (t: Track) => boolean;
  /** 沿用完整混音那一趟的響度量測；分軌要帶，各軌之間的大小聲才不會變。 */
  loudnormMeasured?: LoudnormStats | null;
  /** 修聲；不給就用這個媒體存的設定，null = 這一趟不修。 */
  cleanup?: CleanupSpec | null;
  /** 只輸出剪完之後的這一段。 */
  rangeMs?: CutRange | null;
  /** 寧可小聲也不壓縮。 */
  preserveDynamics?: boolean;
  /** 還沒套用、只是要試聽的效果。 */
  extraEffects?: AudioEffect[];
  /** 換一份時間軸來試聽。 */
  timeline?: Timeline;
  /** 無損格式的位元深度，不給是 16。 */
  bitDepth?: BitDepth;
}

const sep = (p: string) => (p.includes("\\") ? "\\" : "/");

function dirname(p: string): string {
  const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
  return i >= 0 ? p.slice(0, i) : "";
}

/** 成品預設放在音檔旁邊（或設定的資料夾），檔名加 _cut。 */
export function defaultOutPath(media: MediaItem, format: RenderFormat, outputDir: string | null): string {
  const dir = outputDir?.trim() || dirname(media.path);
  return `${dir}${sep(dir || media.path)}${media.name.replace(/\.[^.]+$/, "")}_cut.${format}`;
}

/** `a.mp3` + "_clip" → `a_clip.mp3`。 */
export function withSuffix(path: string, suffix: string): string {
  const i = path.lastIndexOf(".");
  return i <= 0 ? `${path}${suffix}` : `${path.slice(0, i)}${suffix}${path.slice(i)}`;
}

export interface BuiltPlan {
  plan: RenderPlan;
  outMs: number;
  /** 逐段音量平衡算出來的增益。 */
  levels: UnitGain[];
  fxRegions: FxRegion[];
  /** 太短（不到兩端交叉的 20 毫秒）而沒有套到的效果。 */
  droppedFx: AudioEffect[];
}

/** 只留 [from, to) 裡的保留段，時間從 0 算。 */
function sliceKeeps(keeps: readonly Keep[], from: number, to: number): Keep[] {
  return keeps.flatMap((k) => {
    const a = Math.max(k.outStartMs, from);
    const b = Math.min(k.outEndMs, to);
    return b > a ? [{ ...k, srcStartMs: k.srcStartMs + a - k.outStartMs, srcEndMs: k.srcStartMs + b - k.outStartMs, outStartMs: a - from, outEndMs: b - from }] : [];
  });
}

export function buildRenderPlan(mediaId: string, opts: RenderOptions): BuiltPlan | null {
  const media = useProject.getState().media.find((m) => m.id === mediaId);
  if (!media?.probe) return null;
  const tl = opts.timeline ?? timelineOf(mediaId);
  const { byMedia, local: analyses } = useTranscript.getState();
  const d = derive(tl, mediaId, sourceMs(mediaId));
  const from = Math.max(0, Math.round(opts.rangeMs?.startMs ?? 0));
  const to = Math.min(d.outMs, Math.round(opts.rangeMs?.endMs ?? d.outMs));
  if (to <= from) return null;

  const local = analyses[mediaId];
  const levels = opts.leveling && local ? planLevels(d.keeps, byMedia[mediaId]?.vad ?? [], local, opts.targetLufs) : [];
  const input = mixInputOf(mediaId, d);
  const mix = mixOf(tl, levels.length ? { ...input, level: levelPoints(levels) } : input, opts.only);
  const clips = from > 0 || to < d.outMs ? sliceMix(mix, from * FRAMES_PER_MS, to * FRAMES_PER_MS) : mix;
  // 這一趟沒有主錄音的聲音（只輸出配樂軌）就不用修聲
  const voice = clips.some((c) => !c.bed);

  const effects = voice ? [...(useEdits.getState().effects[mediaId] ?? []), ...(opts.extraEffects ?? [])] : [];
  const fx = fxRegionsToOut(effects, sliceKeeps(d.keeps, from, to));
  const spec = opts.cleanup !== undefined ? opts.cleanup : useCleanup.getState().get(mediaId);

  return {
    plan: {
      clips,
      ...(opts.preview ? { preview: true } : {}),
      target_lufs: opts.targetLufs,
      true_peak_dbtp: TRUE_PEAK_DBTP,
      format: opts.format,
      ...(opts.bitDepth && opts.bitDepth !== 16 ? { bit_depth: opts.bitDepth } : {}),
      out_path: opts.outPath,
      channels: Math.max(1, Math.min(2, media.probe.audio?.channels ?? 1)),
      ...(opts.loudnormMeasured ? { loudnorm_measured: opts.loudnormMeasured } : {}),
      ...(voice && spec && isCleanupActive(spec) ? { cleanup: { rumble_hz: spec.rumbleHz, denoise_db: spec.denoiseDb, noise_floor_db: spec.noiseFloorDb, deess_amount: spec.deessAmount } } : {}),
      ...(opts.preserveDynamics ? { preserve_dynamics: true } : {}),
      ...(fx.regions.length ? { fx_regions: fx.regions.map(({ out_start_ms, out_end_ms, chain }) => ({ out_start_ms, out_end_ms, chain })) } : {}),
    },
    outMs: to - from,
    levels,
    fxRegions: fx.regions,
    droppedFx: fx.dropped,
  };
}

/** 啟動輸出並等待完成（狀態列可取消）。 */
export async function runRender(mediaId: string, opts: RenderOptions, onProgress?: (p: RenderProgress) => void): Promise<RenderDone> {
  const media = useProject.getState().media.find((m) => m.id === mediaId);
  if (!media) throw new Error(t("找不到媒體"));
  const built = buildRenderPlan(mediaId, opts);
  if (!built?.plan.clips.length) throw new Error(t("沒有可以輸出的聲音"));
  const jobs = useJobs.getState();
  const jobId = newJobId();
  jobs.upsert({ id: jobId, kind: "render", mediaId, step: t("剪接"), pct: 0, status: "running", message: opts.outPath, cancel: () => void api.renderCancel(jobId) });
  const STAGE: Record<RenderProgress["stage"], string> = { cut: t("剪接"), fx: t("範圍濾波"), measure: t("量測響度"), encode: t("響度正規化 + 編碼") };
  const WEIGHT: Record<RenderProgress["stage"], [number, number]> = { cut: [0, 40], fx: [40, 50], measure: [50, 58], encode: [58, 100] };
  // 監聽器必須先掛好再啟動（失敗很快時 render-done 會早於監聽器註冊）
  let resolveDone: (r: RenderDone) => void = () => {};
  const done = new Promise<RenderDone>((resolve) => (resolveDone = resolve));
  const unProg = await listen<RenderProgress>("render-progress", (ev) => {
    if (ev.payload.job_id !== jobId) return;
    const [a, b] = WEIGHT[ev.payload.stage];
    jobs.upsert({ id: jobId, step: STAGE[ev.payload.stage], pct: Math.round(a + ((b - a) * ev.payload.pct) / 100) });
    onProgress?.(ev.payload);
  });
  const unDone = await listen<RenderDone>("render-done", (ev) => {
    if (ev.payload.job_id === jobId) resolveDone(ev.payload);
  });
  void api.clientLog(`[render] start job=${jobId} clips=${built.plan.clips.length} out=${opts.outPath}`).catch(() => {});
  try {
    await api.renderStart(jobId, media.path, built.plan);
  } catch (e) {
    unProg();
    unDone();
    jobs.upsert({ id: jobId, status: "error", step: t("失敗"), error: String(e), endedAt: Date.now() });
    throw e;
  }
  const r = await done;
  unProg();
  unDone();
  void api.clientLog(`[render] done ok=${r.ok} err=${r.error ?? ""} lufs=${r.output_lufs ?? ""}`).catch(() => {});
  if (r.ok) {
    if (r.dropped?.length) toast.info(t("這個格式寫不進：{items}（成品裡沒有）", { items: r.dropped.join("、") }));
    if (built.droppedFx.length) toast.info(t("有 {n} 段效果太短（不到 20 ms）沒有套用", { n: built.droppedFx.length }));
    jobs.upsert({ id: jobId, status: "done", step: t("完成"), pct: 100, message: `${r.out_path ?? ""} · ${r.output_lufs?.toFixed(1) ?? "?"} LUFS`, endedAt: Date.now() });
  } else if (r.error === "已取消") {
    jobs.upsert({ id: jobId, status: "canceled", step: t("已取消"), endedAt: Date.now() });
  } else {
    jobs.upsert({ id: jobId, status: "error", step: t("失敗"), error: r.error ?? t("未知錯誤"), endedAt: Date.now() });
  }
  return r;
}
