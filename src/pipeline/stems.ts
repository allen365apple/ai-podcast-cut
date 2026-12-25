// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：分軌改成照軌道分
// 分軌輸出：完整混音一個檔，每條軌各一個檔。
//
// 各軌要沿用完整混音那一趟的響度量測。每一軌各自量的話，配樂會被拉到跟人聲一樣大聲，
// 軌跟軌之間的大小聲就跟剪輯時聽到的不一樣了。
import type { LoudnormStats } from "../api";
import { t } from "../i18n";
import type { Timeline, Track } from "../tracks/model";
import { trackName } from "../tracks/names";
import { runRender, withSuffix, type RenderOptions } from "./render";

export interface StemProgress {
  label: string;
  index: number;
  total: number;
}

interface Stem {
  label: string;
  /** 檔名後綴；完整混音沒有。 */
  suffix: string;
  only?: (t: Track) => boolean;
}

/** 要輸出哪幾個檔。只有一條軌有聲音就不用分。 */
export function stemsOf(tl: Timeline): Stem[] {
  const heard = tl.tracks.filter((x) => !x.muted && x.clips.some((c) => !c.muted));
  if (heard.length < 2) return [];
  const used = new Set<string>();
  return [
    { label: t("完整混音"), suffix: "" },
    ...heard.map((x) => {
      const label = trackName(tl, x.id);
      // 名字是自己打的，可能有空白或斜線
      const base = label.replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "") || "track";
      let suffix = `_${base}`;
      for (let n = 2; used.has(suffix.toLowerCase()); n++) suffix = `_${base}_${n}`;
      used.add(suffix.toLowerCase());
      return { label, suffix, only: (y: Track) => y.id === x.id };
    }),
  ];
}

export async function renderStems(mediaId: string, tl: Timeline, opts: RenderOptions, onStep?: (p: StemProgress) => void): Promise<{ label: string; path: string }[]> {
  const stems = stemsOf(tl);
  const out: { label: string; path: string }[] = [];
  let measured: LoudnormStats | null = null;
  for (const [index, s] of stems.entries()) {
    onStep?.({ label: s.label, index, total: stems.length });
    const done = await runRender(mediaId, { ...opts, outPath: withSuffix(opts.outPath, s.suffix), only: s.only, loudnormMeasured: measured });
    if (!done.ok || !done.out_path) throw new Error(done.error ?? t("輸出失敗"));
    measured ??= done.measured ?? null;
    out.push({ label: s.label, path: done.out_path });
  }
  return out;
}
