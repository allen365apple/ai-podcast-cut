// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：剪輯改了之後更新時間軸長度與選取
// 剪輯改了之後，時間軸的長度與選取跟著更新。
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { sourceMs, timelineOf } from "../tracks/current";
import { durationOf } from "../tracks/model";

export function installTimelineSync(): () => void {
  let shown: string | null = null;
  let source = 0;
  const sync = () => {
    const id = useProject.getState().activeMediaId;
    const tl = id ? timelineOf(id) : null;
    const src = id ? sourceMs(id) : 0;
    const fresh = id !== shown || src !== source;
    shown = id;
    source = src;
    const s = useTimeline.getState();
    const ms = tl ? durationOf(tl) : 0;
    if (ms !== s.durMs || fresh) s.setDuration(ms, fresh);
    if (fresh) return s.clearSelection();
    if (s.clips.length && tl) {
      const has = new Set(tl.tracks.flatMap((t) => t.clips.map((c) => c.id)));
      if (!s.clips.every((c) => has.has(c))) s.setClips(s.clips.filter((c) => has.has(c)));
    }
    if (s.gap) s.clearSelection();
    if (s.range && s.range.endMs > ms) s.setRange(s.range.startMs < ms ? { startMs: s.range.startMs, endMs: ms } : null);
  };
  sync();
  const uns = [
    useProject.subscribe((s, p) => {
      if (s.activeMediaId !== p.activeMediaId || s.media !== p.media) sync();
    }),
    useEdits.subscribe((s, p) => {
      const id = useProject.getState().activeMediaId;
      if (id && s.timelines[id] !== p.timelines[id]) sync();
    }),
    useTranscript.subscribe((s, p) => {
      const id = useProject.getState().activeMediaId;
      if (id && s.byMedia[id]?.durationMs !== p.byMedia[id]?.durationMs) sync();
    }),
  ];
  return () => uns.forEach((u) => u());
}
