// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：效果改套在片段上
import { api } from "../api";
import { t } from "../i18n";
import { runRender } from "../pipeline/render";
import type { CutRange } from "../analysis/cuts";
import { activeRange } from "../store/timeline";
import { previewGain } from "../timeline/actions";
import { derivedOf } from "../tracks/current";
import { toOut } from "../tracks/derive";
import type { EffectApplication } from "./spec";

/** A/B 試聽的長度：夠聽出差別，又不用等太久。 */
export const AB_MS = 8000;

export interface AbPair {
  dry: string;
  wet: string;
}

/** 試聽哪一段：從範圍開頭起最多 AB_MS。 */
export function abWindow(range: CutRange): CutRange {
  const startMs = Math.max(0, range.startMs);
  return { startMs, endMs: Math.max(startMs + 500, Math.min(range.endMs, startMs + AB_MS)) };
}

/**
 * 預設的 A/B：兩趟都走正式的 runRender（同一個剪接器、同一條濾鏡路徑），
 * 差別只有「有沒有這個效果」。輸出到快取目錄，dry / wet 各一個檔。
 */
export async function renderAbPair(mediaId: string, range: CutRange, app: EffectApplication): Promise<AbPair> {
  const paths = await api.appPaths();
  const sep = paths.cache_dir.includes("\\") ? "\\" : "/";
  const dir = `${paths.cache_dir}${sep}effects`;
  const dry = `${dir}${sep}ab-dry.mp3`;
  const wet = `${dir}${sep}ab-wet.mp3`;
  const d = derivedOf(mediaId);
  // 效果記的是錄音的時間，試聽要的是剪完之後的位置
  const out = app.kind === "gain" ? activeRange() : { startMs: toOut(d, range.startMs), endMs: toOut(d, range.endMs, "prev") };
  if (!out) throw new Error(t("沒有可以試聽的內容"));
  const base = { format: "mp3" as const, leveling: false, targetLufs: -16, preview: true, rangeMs: abWindow(out) };
  const a = await runRender(mediaId, app.kind === "cleanup" ? { ...base, outPath: dry, cleanup: null } : { ...base, outPath: dry });
  if (!a.ok) throw new Error(a.error ?? t("原始試聽渲染失敗"));
  const change = app.kind === "cleanup" ? { cleanup: app.spec } : app.kind === "gain" ? { timeline: previewGain(mediaId, app.db) } : { extraEffects: app.effects };
  const b = await runRender(mediaId, { ...base, outPath: wet, ...change });
  if (!b.ok) throw new Error(b.error ?? t("處理後試聽渲染失敗"));
  return { dry, wet };
}
