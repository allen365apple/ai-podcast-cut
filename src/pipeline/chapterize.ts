// 最後更新：2026-12-29 00:04（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：換掉的大綱掛在這一筆復原上：從沒有章節開始分、再復原，章節清單也回到空的
// 照 AI 分的章節，把時間軸切開、上色（一筆復原）。
import { basisOf, sentenceBlocks, transcriptKey, type Outline } from "../analysis/outline";
import { useEdits } from "../store/edits";
import { freeOutlineOf, outlineSide, useOutline } from "../store/outline";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { rejoinMainAt, sectionsOfParts, sectionsOfRevision, splitMainAt } from "../tracks/chapterize";
import { sourceMs, timelineOf } from "../tracks/current";

/**
 * 每一大段切成自己的片段、塗上不一樣的顏色，原本的章節顏色整個換掉。回切成幾段；用不了回 0。
 *
 * 這份大綱同時變成「照顏色」那一份（記下它對應的範圍，面板才不會說顏色變了要重新分析），
 * 原樣的另外留在「AI 自己分」。
 *
 * `revise` = 這份是照使用者的交代、從現在的章節改出來的：沒被改到的段落沿用原本的起點、顏色、名字，
 * 旁邊留著的「AI 自己分」也不蓋掉。
 */
export function chapterize(mediaId: string, outline: Outline, { revise = false }: { revise?: boolean } = {}): number {
  const t = useTranscript.getState().byMedia[mediaId];
  if (!t || outline.transcript !== transcriptKey(t)) return 0;
  const old = revise ? sentenceBlocks(useEdits.getState().sections[mediaId] ?? [], t) : [];
  const sections = old.length ? sectionsOfRevision(outline.parts, t, sourceMs(mediaId), old) : sectionsOfParts(outline.parts, t, sourceMs(mediaId));
  if (!sections.length) return 0;
  const before = timelineOf(mediaId);
  // 合併掉的交界：原本切在那裡的那一刀接回去，合起來的章節才是一整段
  const starts = new Set(sections.map((s) => s.startMs));
  const gone = old.map((o) => o.section.startMs).filter((ms) => ms > 0 && !starts.has(ms));
  const timeline = splitMainAt(
    gone.length ? rejoinMainAt(before, mediaId, gone) : before,
    mediaId,
    sections.slice(1).map((s) => s.startMs),
  );
  // 切開之後片段的編號變了，原本選的不能留著
  useTimeline.getState().clearSelection();
  // 這一筆同時換掉大綱：復原時大綱也回到這之前（原本沒有章節的，清單回到空的）
  const tied = outlineSide(mediaId);
  useEdits.getState().commit(mediaId, old.length ? "重新分章節" : "照章節切開上色", { sections, ...(timeline === before ? {} : { timeline }) }, false, undefined, tied.side);
  const { basis: _old, ...plain } = outline;
  const store = useOutline.getState();
  // 被換掉的這份另外留著：大綱中途又被重新分析過、沒跟著復原回去時，面板還找得回對應的名字（見 pickOutline）
  const replaced = store.byMedia[mediaId];
  if (replaced) store.keep(mediaId, replaced);
  if (!old.length || !freeOutlineOf(mediaId)) store.setFree(mediaId, plain);
  store.set(mediaId, { ...plain, basis: basisOf(sections, t) });
  store.setView(mediaId, "color");
  tied.done();
  return sections.length;
}
