// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：軌道的名稱
import { t } from "../i18n";
import type { Timeline } from "./model";

/** 軌道的名字；沒取名就用編號。 */
export function trackName(tl: Timeline, id: string): string {
  const i = tl.tracks.findIndex((x) => x.id === id);
  return tl.tracks[i]?.name || (i > 0 ? t("音軌 {n}", { n: i + 1 }) : t("主軌"));
}
