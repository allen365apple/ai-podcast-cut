// 最後更新：2026-12-31 08:33（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：分界塗在句子中間時，「那一章的第一句」照句子算哪一章，不照塗到哪裡
// 章節清單、時間軸的章節名條共用。只管「拖到第幾格」，真正搬動一律交給 moveTo.ts。
import type { CutRange } from "../analysis/cuts";
import { cutRangeOf } from "../analysis/outline";
import type { Sentence } from "../analysis/types";
import { t } from "../i18n";
import type { ChapterRow } from "../store/chapterRows";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { blocksOf, COPY_AT, shownOf } from "../transcript/copies";
import { derivedOf, timelineOf } from "../tracks/current";
import { hitOf } from "../tracks/derive";
import { toast } from "../ui";
import { moveSelected, type Spot } from "./moveTo";

/** 剪掉的章節不在成品裡：放在它前面，就是放在它後面第一個還在的那一章前面。沒有了就是最後面（rows.length）。 */
const liveFrom = (rows: readonly ChapterRow[], g: number): number => {
  const i = rows.findIndex((r, k) => k >= g && r.at);
  return i < 0 ? rows.length : i;
};

/** 滑鼠在這裡會放到第幾格（第 g 列的前面，rows.length 是最後面）。mids：每一列的中間，由前到後。 */
export const slotAt = (mids: readonly number[], at: number): number => {
  const i = mids.findIndex((m) => at < m);
  return i < 0 ? mids.length : i;
};

/** 放在這一格有沒有差。沒分段的一章，放回自己的前面、後面都等於沒動；分成好幾段的放在旁邊會接成一整章。 */
export function canDrop(rows: readonly ChapterRow[], who: number, g: number): boolean {
  if (!rows[who]?.at) return false;
  const to = liveFrom(rows, g);
  return rows[who].of > 1 || (to !== who && to !== liveFrom(rows, who + 1));
}

/** 這一格在哪裡，講給人看。 */
export function slotName(rows: readonly ChapterRow[], g: number): string {
  const to = liveFrom(rows, g);
  if (to === rows.length) return t("最後面");
  if (to === liveFrom(rows, 0)) return t("最前面");
  const r = rows[to];
  const name = (r.named?.name ?? r.part?.title) || t("未命名");
  return t("放到「{title}」前面", { title: r.of > 1 ? `${name} ${r.nth}/${r.of}` : name });
}

/** 這一格在成品的幾毫秒（時間軸上畫線用）。 */
export function slotMs(rows: readonly ChapterRow[], g: number): number {
  const to = liveFrom(rows, g);
  return rows[to]?.at?.startMs ?? Math.max(0, ...rows.map((r) => r.at?.endMs ?? 0));
}

/** 按「搬到…」的話，要點的是哪一句：那一列在畫面上的第一句。分界塗在句子中間的，那一句算哪一章照清單的。 */
function firstLine(mediaId: string, r: ChapterRow): Sentence | number {
  const own = r.own as CutRange;
  const tr = useTranscript.getState().byMedia[mediaId]!;
  if (r.named) return own.startMs;
  const d = derivedOf(mediaId);
  const [a, b] = r.part ? [tr.sentences[r.part.from].wordIds[0], Math.max(...tr.sentences[r.part.to].wordIds)] : [0, Infinity];
  const inside = (id: number) => {
    const w = tr.words[id];
    const mid = (w.startMs + w.endMs) / 2;
    const k = hitOf(d, mid);
    const ms = k ? k.outStartMs + mid - k.srcStartMs : -1;
    return ms >= own.startMs && ms < own.endMs;
  };
  for (const p of blocksOf(tr, shownOf(tr, d), d)) for (const s of p.sentences) if (s.startMs < COPY_AT && s.wordIds[0] >= a && s.wordIds[0] <= b && s.wordIds.some(inside)) return s;
  return own.startMs;
}

/** 第 g 格換成「搬到…」的哪裡。who：正在搬的是哪一列，沒有就 -1。 */
export function slotSpot(mediaId: string, rows: readonly ChapterRow[], who: number, g: number): Spot {
  const to = liveFrom(rows, g);
  if (to === rows.length) return "end";
  if (to === liveFrom(rows, 0)) return "start";
  // 放在自己另一段的前面：不是「點到自己」，是要接成一整章，所以給時間
  const mine = !!rows[who]?.part && rows[to].part === rows[who].part;
  return mine ? rows[to].own!.startMs : firstLine(mediaId, rows[to]);
}

/** 開始拖之前：搬不動的講原因。 */
export function canLift(mediaId: string, r: ChapterRow | undefined): boolean {
  if (!r?.at) return false;
  if (!timelineOf(mediaId).tracks[0].locked) return true;
  toast.info(t("這一軌鎖住了"));
  return false;
}

/** 放開：整章選起來，照「搬到…」的做法搬。rows 是放開那一刻的清單。 */
export function dropChapter(mediaId: string, rows: readonly ChapterRow[], who: number, g: number): boolean {
  const tr = useTranscript.getState().byMedia[mediaId];
  const r = rows[who];
  if (!tr || !r || !canDrop(rows, who, g)) return false;
  const at = slotSpot(mediaId, rows, who, g);
  const s = useTimeline.getState();
  if (r.part) s.setWords(cutRangeOf(tr, r.part.from, r.part.to));
  else s.setRange({ startMs: r.named!.startMs, endMs: r.named!.endMs });
  return moveSelected(at);
}
