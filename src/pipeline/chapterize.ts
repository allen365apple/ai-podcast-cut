// 最後更新：2026-12-28 21:14（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：照 AI 分的章節把主軌切開、每段上不同的顏色
// 照 AI 分的章節，把時間軸切開、上色（一筆復原）。
import { basisOf, transcriptKey, type Outline } from "../analysis/outline";
import { useEdits } from "../store/edits";
import { useOutline } from "../store/outline";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { sectionsOfParts, splitMainAt } from "../tracks/chapterize";
import { sourceMs, timelineOf } from "../tracks/current";

/**
 * 每一大段切成自己的片段、塗上不一樣的顏色，原本的章節顏色整個換掉。回切成幾段；用不了回 0。
 *
 * 這份大綱同時變成「照顏色」那一份（記下它對應的範圍，面板才不會說顏色變了要重新分析），
 * 原樣的另外留在「AI 自己分」。
 */
export function chapterize(mediaId: string, outline: Outline): number {
  const t = useTranscript.getState().byMedia[mediaId];
  if (!t || outline.transcript !== transcriptKey(t)) return 0;
  const sections = sectionsOfParts(outline.parts, t, sourceMs(mediaId));
  if (!sections.length) return 0;
  const before = timelineOf(mediaId);
  const timeline = splitMainAt(
    before,
    mediaId,
    sections.slice(1).map((s) => s.startMs),
  );
  // 切開之後片段的編號變了，原本選的不能留著
  useTimeline.getState().clearSelection();
  useEdits.getState().commit(mediaId, "照章節切開上色", { sections, ...(timeline === before ? {} : { timeline }) }, false);
  const { basis: _old, ...plain } = outline;
  const store = useOutline.getState();
  store.setFree(mediaId, plain);
  store.set(mediaId, { ...plain, basis: basisOf(sections, t) });
  store.setView(mediaId, "color");
  return sections.length;
}
