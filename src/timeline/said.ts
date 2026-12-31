// 最後更新：2026-12-31 06:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：復原清單、「搬到…」那一條要寫出是哪一句，動到的字從這裡拿
import type { CutRange } from "../analysis/cuts";
import { headOf } from "../analysis/outline";
import { t } from "../i18n";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { derivedOf } from "../tracks/current";
import { hitOf, srcRanges } from "../tracks/derive";
import { endOf, type Clip } from "../tracks/model";

/** 這幾段錄音是哪幾句：「第一句」，好幾句就「第一句」到「最後一句」。gone：要的是已經剪掉的字。沒有字回空的。 */
export function saidIn(mediaId: string, src: readonly CutRange[], { gone = false, max = 9 } = {}): string {
  const tr = useTranscript.getState().byMedia[mediaId];
  if (!tr) return "";
  const d = derivedOf(mediaId);
  const mids = src.flatMap((r) => tr.words.filter((w) => w.endMs > r.startMs && w.startMs < r.endMs).map((w) => ({ w, mid: (w.startMs + w.endMs) / 2, r })));
  const ids = mids.filter(({ mid, r }) => mid >= r.startMs && mid < r.endMs && !hitOf(d, mid) === gone).map(({ w }) => w.id);
  if (!ids.length) return "";
  const picked = new Set(ids);
  const textOf = (id: number) => {
    const s = tr.sentences.find((x) => x.wordIds.includes(id));
    return { s, text: headOf((s?.wordIds ?? [id]).filter((x) => picked.has(x)).map((x) => tr.words[x].text).join(""), max) };
  };
  const [x, y] = [textOf(ids[0]), textOf(ids[ids.length - 1])];
  if (!x.text) return "";
  return x.s === y.s || !y.text ? t("「{title}」", { title: x.text }) : t("「{a}」到「{b}」", { a: x.text, b: y.text });
}

/** 成品的這幾段是哪幾句。 */
export const heardAt = (mediaId: string, out: readonly CutRange[], max?: number): string => saidIn(mediaId, out.flatMap((r) => srcRanges(derivedOf(mediaId), r)), { max });

/** 復原清單上的一步：認得出是哪一句就寫出來，沒有字的寫做了什麼就好。 */
export function stepName(does: "cut" | "back" | "move", s: string): string {
  if (does === "cut") return s ? t("剪掉{s}", { s }) : "剪掉";
  if (does === "back") return s ? t("放回{s}", { s }) : "放回來";
  return s ? t("搬{s}", { s }) : "搬移一段";
}

/** 片段叫什麼：配樂、音效寫檔名，主要錄音的寫裡面說了什麼。 */
export function clipsSaid(mediaId: string, clips: readonly Clip[]): string {
  const c = clips[0];
  if (!c) return "";
  if (c.mediaId === mediaId) return heardAt(mediaId, clips.filter((x) => x.mediaId === mediaId).map((x) => ({ startMs: x.startMs, endMs: endOf(x) })));
  const title = c.name || useProject.getState().media.find((m) => m.id === c.mediaId)?.name;
  return title ? t("「{title}」", { title: headOf(title, 14) }) : "";
}
