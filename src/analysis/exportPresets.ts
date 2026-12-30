// 最後更新：2026-12-31 04:15（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：−16 只寫 Apple：Spotify 官方沒有給 Podcast 數字
// 輸出預設集（Premiere / Audition 的 Export Presets）。
//
// 每一集輸出前都要重複做同樣四個決定：格式、目標響度、要不要逐段平衡、要不要分軌。
// 實際上它們只有幾種固定組合 —— 平台規範是別人訂的，不是每次要想的東西。
//
// **內建的不存進設定檔**：只存使用者自己另存的那幾個。全部存下來的話，
// 之後平台改了規範（Spotify 從 −14 改掉之類）、或我們修正了某個內建值，
// 舊使用者會被凍在舊版本而且完全無感 —— 跟提示詞覆寫、贅字詞表同一個道理。

import type { RenderFormat } from "../pipeline/render";
import { effectiveBitDepth } from "./convertPlan";
import { hasRates, isRate, isRenderFormat, type BitDepth, type Rate } from "./formats";

export interface ExportPreset {
  id: string;
  label: string;
  format: RenderFormat;
  targetLufs: number;
  /** 逐段音量平衡。 */
  leveling: boolean;
  /** 同時輸出分軌（沒有 overlay 時這個選項本來就不會生效）。 */
  stems: boolean;
  /** mp3、m4a 的音質；沒有 = 標準。 */
  rate?: Rate;
  /** 無損格式的位元深度；沒有 = 16。 */
  bitDepth?: BitDepth;
  /** 內建的（不可刪、不進設定檔）。 */
  builtin?: boolean;
  /** 為什麼是這些值 —— 使用者要判斷該選哪一個。 */
  note?: string;
  /** 檔名加在副檔名前面：同一集輸出兩個平台的版本，後一個才不會蓋掉前一個。 */
  suffix?: string;
}

/**
 * 內建預設。平台規範查核日期 2026-12-31：
 * - Apple Podcasts：−16 LKFS ±1、真實峰值 ≤ −1（podcasters.apple.com/support/893-audio-requirements）
 * - Spotify Podcast：Delivery Specification v1.10 沒有響度要求；廣告規格是 −16 ±1.5、峰值 ≤ −2
 * - Spotify 音樂：播放時調到 −14、峰值 ≤ −1（support.spotify.com 的 Loudness normalization）
 * - YouTube：官方沒公布數字；−14 是外界實測的播放基準，只會把太大聲的壓小
 *
 * 真實峰值一律用 TRUE_PEAK_DBTP（見 loudness/compliance.ts），所以預設裡不放。
 */
export const BUILTIN_PRESETS: ExportPreset[] = [
  {
    id: "youtube-talk",
    label: "YouTube",
    format: "mp3",
    targetLufs: -14,
    leveling: true,
    stems: false,
    builtin: true,
    suffix: "_YouTube",
    note: "YouTube 沒公布數字；−14 是外界實測的播放基準。比它大聲會被壓小，比它小聲不會被拉大。",
  },
  {
    id: "podcast",
    label: "Podcast（Apple / Spotify）",
    format: "mp3",
    targetLufs: -16,
    leveling: true,
    stems: false,
    builtin: true,
    suffix: "_Podcast",
    note: "Apple 官方：−16 ±1，峰值不超過 −1。Spotify 沒有規定單集響度，它的 Podcast 廣告也是 −16。",
  },
  {
    id: "music-platform",
    label: "音樂（Spotify / YouTube）",
    format: "mp3",
    targetLufs: -14,
    leveling: false,
    stems: false,
    builtin: true,
    note: "Spotify 官方：播放時把歌曲調到 −14。逐段平衡關掉，音樂的動態要留著。",
  },
  {
    id: "broadcast",
    label: "廣播（EBU R128）",
    format: "wav",
    targetLufs: -23,
    leveling: true,
    stems: false,
    builtin: true,
    note: "電台與電視的交件規範。用 wav 是因為交件通常不收失真壓縮。",
  },
  {
    id: "editorial",
    label: "交給剪接（分軌 wav）",
    format: "wav",
    targetLufs: -16,
    leveling: true,
    stems: true,
    builtin: true,
    note: "人聲一軌、每個角色各一軌，讓影片端自己決定音樂多大聲。",
  },
];

/** 打開輸出視窗時先設好的選項；沒給的照視窗自己的預設。 */
export interface ExportDraft extends Partial<Pick<ExportPreset, "format" | "targetLufs" | "leveling" | "stems" | "rate" | "bitDepth">> {
  /** 照哪一個輸出預設（檔名會加上平台的名字）。 */
  preset?: string;
  what?: "both" | "audio" | "srt";
  preserveDynamics?: boolean;
  /** 檔名，不含副檔名。 */
  name?: string;
  /** 有標入出點，但要出整集。 */
  whole?: boolean;
  /** range 是另外指定的一段，不是入點到出點。 */
  span?: boolean;
}

/** 目標響度的選項（輸出與設定共用）。 */
export const LOUDNESS_TARGETS: { value: number; label: string }[] = [
  { value: -14, label: "−14　YouTube" },
  { value: -16, label: "−16　Apple Podcast" },
  { value: -19, label: "−19　單聲道 Podcast" },
  { value: -23, label: "−23　廣播 EBU R128" },
];

/** 預設集的可比較部分 —— 用來判斷目前的設定跟哪一個預設一致。 */
export type PresetShape = Pick<ExportPreset, "format" | "targetLufs" | "leveling" | "stems" | "rate" | "bitDepth">;

/** 音質：只看這個格式用得到的那一個。 */
const quality = (p: PresetShape): string => String(hasRates(p.format) ? (p.rate ?? "standard") : (effectiveBitDepth(p.format, p.bitDepth ?? 16) ?? ""));

export function sameShape(a: PresetShape, b: PresetShape): boolean {
  return a.format === b.format && a.targetLufs === b.targetLufs && a.leveling === b.leveling && a.stems === b.stems && quality(a) === quality(b);
}

/**
 * 目前的設定對應哪一個預設（找不到回 null＝「自訂」）。
 * 內建的優先：使用者另存了一個跟內建一模一樣的，顯示內建的名字比較不會混淆。
 */
export function matchPreset(cur: PresetShape, user: ExportPreset[]): ExportPreset | null {
  return BUILTIN_PRESETS.find((p) => sameShape(p, cur)) ?? user.find((p) => sameShape(p, cur)) ?? null;
}

/** 內建 + 使用者的，內建排前面。 */
export function allPresets(user: ExportPreset[]): ExportPreset[] {
  return [...BUILTIN_PRESETS, ...user];
}

/** 從名稱做一個穩定的 id；撞名時加序號，不會蓋掉別人。 */
export function presetId(label: string, existing: ExportPreset[]): string {
  const base = label.trim().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").toLowerCase() || "preset";
  if (!existing.some((p) => p.id === base)) return base;
  for (let i = 2; ; i++) {
    const cand = `${base}-${i}`;
    if (!existing.some((p) => p.id === cand)) return cand;
  }
}

/**
 * 另存一個使用者預設。同名的就覆蓋（使用者按第二次「另存」通常是想改掉它）。
 * 內建的名稱不能被佔用 —— 不然清單裡會有兩個「Podcast」。
 */
export function saveUserPreset(user: ExportPreset[], label: string, shape: PresetShape): ExportPreset[] {
  const name = label.trim();
  if (!name) return user;
  if (BUILTIN_PRESETS.some((p) => p.label === name)) return user;
  const existing = user.find((p) => p.label === name);
  if (existing) return user.map((p) => (p.label === name ? { ...p, ...shape } : p));
  return [...user, { id: presetId(name, allPresets(user)), label: name, ...shape }];
}

export function removeUserPreset(user: ExportPreset[], id: string): ExportPreset[] {
  return user.filter((p) => p.id !== id);
}

/** 前端的形狀 → 設定檔的形狀（Rust 端是 snake_case）。 */
export function toStored(p: ExportPreset) {
  return { id: p.id, label: p.label, format: p.format, target_lufs: p.targetLufs, leveling: p.leveling, stems: p.stems, rate: p.rate && p.rate !== "standard" ? p.rate : "", bit_depth: p.bitDepth ?? 0 };
}

/** 從設定檔讀回來時擋掉壞資料 —— 手改過的設定檔不該讓輸出對話框整個掛掉。 */
export function parseUserPresets(raw: unknown): ExportPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: ExportPreset[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const p = x as Partial<ExportPreset>;
    if (typeof p.id !== "string" || typeof p.label !== "string") continue;
    if (!isRenderFormat(p.format)) continue;
    const lufs = typeof p.targetLufs === "number" ? p.targetLufs : (x as { target_lufs?: unknown }).target_lufs;
    if (typeof lufs !== "number" || !Number.isFinite(lufs)) continue;
    const depth = p.bitDepth ?? (x as { bit_depth?: unknown }).bit_depth;
    out.push({
      id: p.id,
      label: p.label,
      format: p.format,
      targetLufs: lufs,
      leveling: p.leveling !== false,
      stems: p.stems === true,
      ...(isRate(p.rate) && p.rate !== "standard" ? { rate: p.rate } : {}),
      ...(depth === 24 || depth === 32 ? { bitDepth: depth } : {}),
    });
  }
  return out;
}
