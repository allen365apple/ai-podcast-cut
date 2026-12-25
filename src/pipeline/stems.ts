// 最後更新：2026-12-26 06:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：回報完整混音的響度；取消不再當成錯誤
// 分軌輸出：完整混音一個檔，每條軌各一個檔。
//
// 各軌要沿用完整混音那一趟的響度量測。每一軌各自量的話，配樂會被拉到跟人聲一樣大聲，
// 軌跟軌之間的大小聲就跟剪輯時聽到的不一樣了。
import type { RenderDone } from "../api";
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

/** 一個一個輸出。中途失敗或取消就停，回那一個的結果；都成功回完整混音的結果。 */
export async function renderStems(mediaId: string, tl: Timeline, opts: RenderOptions, onStep?: (p: StemProgress) => void): Promise<{ done: RenderDone; labels: string[] }> {
  const stems = stemsOf(tl);
  let mix: RenderDone | null = null;
  for (const [index, s] of stems.entries()) {
    onStep?.({ label: s.label, index, total: stems.length });
    const done = await runRender(mediaId, { ...opts, outPath: withSuffix(opts.outPath, s.suffix), only: s.only, loudnormMeasured: mix?.measured ?? null });
    if (!done.ok) return { done, labels: [] };
    mix ??= done;
  }
  if (!mix) throw new Error(t("沒有可以輸出的聲音"));
  return { done: mix, labels: stems.map((s) => s.label) };
}
