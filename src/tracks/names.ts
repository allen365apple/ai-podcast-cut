// 最後更新：2026-12-30 13:51（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：軌道照自己那一區編號
import { t } from "../i18n";
import type { Timeline } from "./model";

/** 軌道的名字；沒取名就用編號，各區各自編，別區多一條不會跟著改名。 */
export function trackName(tl: Timeline, id: string): string {
  const x = tl.tracks.find((y) => y.id === id);
  if (x?.name) return x.name;
  if (!x || x.kind === "main") return t("主要錄音");
  const n = tl.tracks.filter((y) => y.kind === x.kind).indexOf(x) + 1;
  // 主要錄音算第一條，另外加的從 2 開始
  return x.kind === "voice" ? t("錄音 {n}", { n: n + 1 }) : t("音軌 {n}", { n });
}
