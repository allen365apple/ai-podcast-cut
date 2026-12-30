// 最後更新：2026-12-30 14:43（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：標準 MP3 的大小照真實節目重估
import type { RenderFormat } from "../pipeline/render";
import { FORMATS, isRenderFormat, rateKbps, type BitDepth, type Rate } from "../analysis/formats";

/** 外面的「音質」選單只放這幾種；其他格式在「進階」。 */
export interface Quality {
  id: string;
  /** 選單上的字（翻譯用的原文）。 */
  label: string;
  format: RenderFormat;
  rate: Rate;
}

export const QUALITIES: readonly Quality[] = [
  { id: "podcast", label: "標準　MP3，適合 Podcast", format: "mp3", rate: "standard" },
  { id: "small", label: "檔案小　MP3，傳給人聽", format: "mp3", rate: "small" },
  { id: "lossless", label: "無損　WAV，給後製用", format: "wav", rate: "standard" },
];

/** 一秒大約幾千位元。mp3 是變動的：雙聲道照一集 82 分鐘的真實節目（82 MB），單聲道照合成的說話聲實際編過；flac 約是 wav 的一半。 */
function kbps(format: RenderFormat, channels: number, depth: BitDepth, rate: Rate): number {
  const fixed = rateKbps(format, rate, channels);
  if (fixed) return fixed;
  const pcm = (48_000 * channels * depth) / 1000;
  if (format === "flac") return pcm * 0.55;
  if (FORMATS[format].lossless) return pcm;
  // m4a 的位元率是固定的；其他會跟著聲道數變
  if (format === "m4a") return 192;
  if (format === "mp3") return channels > 1 ? 134 : 88;
  return (format === "opus" ? 96 : 192) * (channels > 1 ? 1 : 0.6);
}

export const estimateBytes = (format: RenderFormat, ms: number, channels: number, depth: BitDepth = 16, rate: Rate = "standard"): number => (kbps(format, channels, depth, rate) * ms) / 8;

/** 檔案大小：跟 Finder 一樣用 1000 進位。 */
export function sizeText(bytes: number): string {
  const mb = bytes / 1e6;
  if (mb >= 1000) return `${(mb / 1000).toFixed(1)} GB`;
  return `${mb >= 10 ? Math.round(mb) : Math.max(0.1, mb).toFixed(1)} MB`;
}

/** 路徑拆成資料夾、檔名（不含副檔名）。只有認得的副檔名才拿掉：「第 3.5 集」的點不是副檔名。 */
export function splitPath(path: string): { dir: string; sep: string; stem: string } {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const base = path.slice(i + 1);
  const dot = base.lastIndexOf(".");
  return { dir: i >= 0 ? path.slice(0, i) : "", sep: path.includes("\\") ? "\\" : "/", stem: dot > 0 && isRenderFormat(base.slice(dot + 1).toLowerCase()) ? base.slice(0, dot) : base };
}

/** 沒有輸出成功：接下來可以怎麼做。認不得的原因就請他再試、再不行回報。 */
export function failHelp(error: string): string {
  if (/no space|os error 28|os error 112|disk full|空間不足/i.test(error)) return "硬碟滿了。清出一些空間，或換一個位置再輸出。";
  if (/permission|not permitted|access is denied|os error (1|5|13|30)\b|read-only/i.test(error)) return "這個位置不能存檔。換一個位置再輸出。";
  if (/not found|no such file|os error (2|3)\b|找不到/i.test(error)) return "錄音檔或資料夾不在原來的地方。接回隨身碟、放回原位再輸出。";
  return "再按一次輸出。還是不行，就到 AI 窗格按「回報 Bug」。";
}
