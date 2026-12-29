// 最後更新：2026-12-29 16:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：剪輯改了之後，入點、出點跟著內容走
// 剪輯改了之後，時間軸的長度與選取跟著更新。
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { sourceMs, timelineOf } from "../tracks/current";
import { durationOf, type Clip } from "../tracks/model";
import { remap } from "../tracks/ops";

export function installTimelineSync(): () => void {
  let shown: string | null = null;
  let source = 0;
  /** 上一次看到的主軌：剪輯改了要靠它算出入點、出點的內容移到哪裡。 */
  let was: readonly Clip[] = [];
  const sync = () => {
    const id = useProject.getState().activeMediaId;
    const tl = id ? timelineOf(id) : null;
    const src = id ? sourceMs(id) : 0;
    const fresh = id !== shown || src !== source;
    shown = id;
    source = src;
    const s = useTimeline.getState();
    const ms = tl ? durationOf(tl) : 0;
    const before = was;
    was = tl?.tracks[0].clips ?? [];
    if (ms !== s.durMs || fresh) s.setDuration(ms, fresh);
    if (fresh) {
      s.clearMarks();
      return s.clearSelection();
    }
    // 跟播放線一樣：剪掉、放回來跟著內容走；只是搬動片段就留在原地
    if (before !== was && useEdits.getState().follow) s.moveMarks((at) => remap(before, was, at));
    if (s.clips.length && tl) {
      const has = new Set(tl.tracks.flatMap((t) => t.clips.map((c) => c.id)));
      if (!s.clips.every((c) => has.has(c))) s.setClips(s.clips.filter((c) => has.has(c)));
    }
    if (s.gap) s.clearSelection();
    // 上面可能已經跟著標記移過了，要看現在的
    const { range } = useTimeline.getState();
    if (range && range.endMs > ms) s.setRange(range.startMs < ms ? { startMs: range.startMs, endMs: ms } : null);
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
