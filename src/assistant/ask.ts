// 最後更新：2026-12-30 13:47（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：把時間軸上的片段、接點、某一條麥克風的一段交給 AI 助手
import { useChat } from "../store/chat";
import { flipPanel, inFront } from "../store/dock";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { useUi } from "../store/ui";
import { derivedOf } from "../tracks/current";
import type { CutRange } from "../analysis/cuts";
import { trackName } from "../tracks/names";
import { clipAtMs } from "../tracks/model";
import { quoteClips, quoteSeam, type Quote } from "./quote";

/** 引用放進對話框；窗格關著就打開，疊在別的分頁後面就翻到前面。 */
export function askAi(mediaId: string, q: Quote | null): boolean {
  if (!q) return false;
  useChat.getState().quote(mediaId, q);
  const ui = useUi.getState();
  if (!inFront("ai", ui.aiOpen)) flipPanel("ai", ui.aiOpen, ui.setAiOpen);
  return true;
}

const nameOf = (id: string) => useProject.getState().media.find((m) => m.id === id)?.name ?? "";
const textOf = (mediaId: string) => useTranscript.getState().byMedia[mediaId] ?? null;

/** 時間軸上的這幾段。 */
export function askClips(mediaId: string, ids: readonly string[]): boolean {
  const d = derivedOf(mediaId);
  const rows = d.tl.tracks.map((x) => ({ id: x.id, clips: x.clips.filter((c) => ids.includes(c.id)) })).filter((x) => x.clips.length);
  return askAi(mediaId, quoteClips(textOf(mediaId), d, rows.flatMap((x) => x.clips), nameOf, rows.map((x) => trackName(d.tl, x.id)).join("、")));
}

/** 這一段跟後一段接起來的地方。 */
export function askSeam(mediaId: string, left: string): boolean {
  const d = derivedOf(mediaId);
  const row = d.tl.tracks.find((x) => x.clips.some((c) => c.id === left));
  const i = row?.clips.findIndex((c) => c.id === left) ?? -1;
  const next = row?.clips[i + 1];
  return !!row && !!next && askAi(mediaId, quoteSeam(textOf(mediaId), d, row.clips[i], next, nameOf, trackName(d.tl, row.id)));
}

/** 分軌其中一條（label 是它的名字）上選的一段。 */
export function askLane(mediaId: string, lane: CutRange & { track: string }, label: string): boolean {
  const d = derivedOf(mediaId);
  const row = d.tl.tracks.find((x) => x.id === lane.track);
  const c = row && clipAtMs(row, lane.startMs);
  if (!c) return false;
  const [a, b] = [Math.max(lane.startMs, c.startMs), Math.min(lane.endMs, c.startMs + c.outMs - c.inMs)];
  const part = { ...c, inMs: c.inMs + a - c.startMs, outMs: c.inMs + b - c.startMs, startMs: a };
  return askAi(mediaId, quoteClips(textOf(mediaId), d, [part], nameOf, label));
}
