// 最後更新：2026-12-31 05:11（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：選一段字或一個章節，按「搬到…」，再點要放在哪一句前面
import type { CutRange } from "../analysis/cuts";
import { cutRangeOf } from "../analysis/outline";
import type { Sentence, Transcript } from "../analysis/types";
import { seek } from "../engine/player";
import { t } from "../i18n";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { COPY_AT, sentenceIn } from "../transcript/copies";
import { startOf } from "../transcript/order";
import { derivedOf, editTimeline, timelineOf } from "../tracks/current";
import { hitOf, outRuns, type Derived } from "../tracks/derive";
import { endOf, trackEnd } from "../tracks/model";
import { moveRun } from "../tracks/move";
import { toast } from "../ui";

const midOf = (w: { startMs: number; endMs: number }) => (w.startMs + w.endMs) / 2;

/** 選的字連同自己的停頓：整句的照剪整句的算法，跟 AI 搬的一樣；半句的切在兩個字中間。 */
function whole(tr: Transcript, r: CutRange): CutRange {
  const ids = tr.words.filter((w) => midOf(w) >= r.startMs && midOf(w) < r.endMs).map((w) => w.id);
  if (!ids.length) return r;
  const [a, b] = [ids[0], ids[ids.length - 1]];
  const [i, j] = [tr.sentences.findIndex((s) => s.wordIds[0] === a), tr.sentences.findIndex((s) => s.wordIds[s.wordIds.length - 1] === b)];
  const between = (x: number) => (tr.words[x - 1] && tr.words[x] ? (Math.min(tr.words[x - 1].endMs, tr.words[x].startMs) + tr.words[x].startMs) / 2 : null);
  return {
    startMs: i >= 0 ? cutRangeOf(tr, i, i).startMs : (between(a) ?? r.startMs),
    endMs: j >= 0 ? cutRangeOf(tr, j, j).endMs : (between(b + 1) ?? r.endMs),
  };
}

/** 選著的是成品的哪一塊；沒有選、或散在好幾處，回原因。 */
export function movingRun(): CutRange | string {
  const id = useProject.getState().activeMediaId;
  const s = useTimeline.getState();
  const tr = id ? useTranscript.getState().byMedia[id] : null;
  if (!id || !tr) return "還沒有逐字稿";
  const tl = timelineOf(id);
  if (tl.tracks[0].locked) return "這一軌鎖住了";
  if (s.words) {
    const d = derivedOf(id);
    const { startMs, endMs } = s.words;
    // 剪掉一句會留一點停頓，所以看字，不看聲音還有沒有
    if (!tr.words.some((w) => midOf(w) >= startMs && midOf(w) < endMs && hitOf(d, midOf(w)))) return "這一段已經剪掉了，先放回來";
    const runs = outRuns(d, whole(tr, s.words)).filter((r) => r.endMs - r.startMs >= 20);
    return runs.length > 1 ? "這一段現在散在好幾個地方，一次選一處" : runs[0];
  }
  if (s.range) return { startMs: s.range.startMs, endMs: s.range.endMs };
  const row = tl.tracks[0].clips;
  const at = row.flatMap((c, i) => (s.clips.includes(c.id) ? [i] : []));
  if (!at.length || at.length !== s.clips.length) return "先選一段字、一個章節，或主要錄音的一段";
  const [a, b] = [at[0], at[at.length - 1]];
  return b - a === at.length - 1 ? { startMs: row[a].startMs, endMs: endOf(row[b]) } : "選的幾段沒有連在一起，一次選一處";
}

/** 這一句的前面在成品的哪裡。s 是畫面上的那一塊（可能只有半句，或是複製出來的那一份）。 */
export function beforeSentence(tr: Transcript, d: Derived, s: Sentence): number {
  if (s.startMs >= COPY_AT) return s.startMs - COPY_AT;
  const first = s.wordIds.map((id) => tr.words[id]).find((w) => w && hitOf(d, midOf(w)));
  const k = first && hitOf(d, midOf(first));
  if (!first || !k) return startOf(d, tr.words, s.wordIds, null);
  const i = tr.sentences.findIndex((x) => x.id === sentenceIn(s.id) && x.wordIds[0] === first.id);
  const src = i >= 0 ? cutRangeOf(tr, i, i).startMs : first.startMs;
  return k.outStartMs + Math.max(src, k.srcStartMs) - k.srcStartMs;
}

/** 把選著的那一段搬過去。to：最前面、最後面，或畫面上的哪一句前面。 */
export function moveSelected(to: "start" | "end" | Sentence): boolean {
  const id = useProject.getState().activeMediaId;
  const run = movingRun();
  if (!id || typeof run === "string") {
    if (typeof run === "string") toast.info(t(run));
    return false;
  }
  const tl = timelineOf(id);
  const at = to === "start" ? 0 : to === "end" ? trackEnd(tl.tracks[0]) : beforeSentence(useTranscript.getState().byMedia[id]!, derivedOf(id), to);
  if (at > run.startMs - 1 && at < run.endMs + 1) {
    toast.info(t("它本來就在那裡，點別的地方"));
    return false;
  }
  const { words, range } = useTimeline.getState();
  if (!editTimeline(id, "搬移一段", (x) => moveRun(x, run, at), false)) return false;
  // 還是選著它：看得出來搬到哪了，按播放就從它開始聽
  const len = run.endMs - run.startMs;
  const now = at > run.startMs && tl.autoJoin ? at - len : at;
  if (words) useTimeline.getState().setWords(words);
  else useTimeline.getState().setRange({ startMs: now, endMs: now + len }, range?.word);
  seek(now);
  return true;
}
