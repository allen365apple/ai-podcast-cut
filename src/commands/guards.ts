// 最後更新：2026-12-31 04:15（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：「先選一段」說清楚怎麼選
import { useDock } from "../store/dock";
import { useEdits } from "../store/edits";
import { useJobs } from "../store/jobs";
import { useProject } from "../store/project";
import { useSettings } from "../store/settings";
import { activeRange, useTimeline } from "../store/timeline";
import { useSoundPanel } from "../store/soundPanel";
import { useUi } from "../store/ui";
import { selectedSource } from "../timeline/actions";
import { OK, bumpCommandTick } from "./registry";
import type { Enabled } from "./types";

/**
 * 指令的守門（enabled）：讀 store 的 getState()。
 * 這裡的字串是 zh key，會直接顯示在 tooltip 與 toast 上 —— 每一句都要進 locales。
 */

export function activeId(): string | null {
  return useProject.getState().activeMediaId;
}

export function needsMedia(): Enabled {
  return activeId() ? OK : { ok: false, why: "先開啟一個音檔" };
}

export function needsAnalysis(): Enabled {
  const m = needsMedia();
  if (!m.ok) return m;
  const st = useProject.getState();
  const media = st.media.find((x) => x.id === st.activeMediaId);
  return media?.analysis === "ready" ? OK : { ok: false, why: "還沒有逐字稿" };
}

export function needsNotAnalyzing(): Enabled {
  const m = needsMedia();
  if (!m.ok) return m;
  const st = useProject.getState();
  const media = st.media.find((x) => x.id === st.activeMediaId);
  return media?.analysis === "analyzing" ? { ok: false, why: "正在辨識" } : OK;
}

/** 只點一下是移播放線，不是選取。 */
export const PICK_FIRST = "先選一段：逐字稿按住拖過要的字（點兩下選整句），或播到開頭按 I、播到結尾按 O";
export function needsSelection(): Enabled {
  const m = needsMedia();
  if (!m.ok) return m;
  return activeRange() ? OK : { ok: false, why: PICK_FIRST };
}

/** 選到的地方要有主要錄音的聲音（降噪這類效果是做在錄音上的）。 */
export function needsVoice(): Enabled {
  const s = needsSelection();
  if (!s.ok) return s;
  return selectedSource().length ? OK : { ok: false, why: "只能用在主要的錄音上" };
}

export const needsClips = (): Enabled => (useTimeline.getState().clips.length ? OK : { ok: false, why: "先選一個片段" });

/** 選了片段、空白、一段範圍、接點上的交叉淡化，或逐字稿的字（剪掉的字也算）。 */
export function needsClipsOrRange(): Enabled {
  const s = useTimeline.getState();
  return needsMedia().ok && (s.words || s.seam) ? OK : needsSelection();
}

/** 上面那些，或分軌其中一條的一段。只給認得「單條」的指令用（剪掉＝那一條靜音、清除選取）：複製、只保留這些是對整個片段做的。 */
export function needsAnyPick(): Enabled {
  return needsMedia().ok && useTimeline.getState().lane ? OK : needsClipsOrRange();
}

/** 主錄音有分軌（混音之外還有各支麥克風）。 */
export function needsStems(): Enabled {
  const m = needsMedia();
  if (!m.ok) return m;
  return useEdits.getState().stems[useProject.getState().activeMediaId ?? ""]?.list.length ? OK : { ok: false, why: "這個錄音沒有分軌" };
}

export function needsTwoMedia(): Enabled {
  return useProject.getState().media.length >= 2 ? OK : { ok: false, why: "媒體清單裡要有兩個以上的檔案" };
}

export function needsAnyMedia(): Enabled {
  return useProject.getState().media.length > 0 ? OK : { ok: false, why: "媒體清單裡要有檔案" };
}

export function needsHistory(dir: "undo" | "redo"): Enabled {
  const d = useEdits.getState();
  const n = dir === "undo" ? d.past.length : d.future.length;
  return n ? OK : { ok: false, why: dir === "undo" ? "還沒有可以復原的動作" : "沒有可以重做的動作" };
}

export function needsClaude(): Enabled {
  const c = useSettings.getState().claude;
  return c && !c.installed ? { ok: false, why: "需要安裝並登入 Claude Code CLI" } : OK;
}

const busy = (jobs: { status: string }[]) => jobs.some((j) => j.status === "running" || j.status === "queued");

/** 分析與輸出是這一頁在跑的，換頁會中斷。 */
export const needsIdle = (): Enabled => (busy(useJobs.getState().jobs) ? { ok: false, why: "等目前的工作做完再切換" } : OK);

/** enabled() 讀的東西一變就 bump；只挑會影響「能不能做」的欄位，播放線不算。 */
let installed = false;
export function installCommandReactivity(): () => void {
  if (installed) return () => {};
  installed = true;
  const uns = [
    // 進度每秒都在變，只有「開始」和「都做完」才需要更新
    useJobs.subscribe((s, p) => {
      if (s.jobs !== p.jobs && busy(s.jobs) !== busy(p.jobs)) bumpCommandTick();
    }),
    useProject.subscribe((s, p) => {
      if (s.activeMediaId !== p.activeMediaId || s.media !== p.media || s.dirty !== p.dirty || s.path !== p.path) bumpCommandTick();
    }),
    useEdits.subscribe((s, p) => {
      if (s.timelines !== p.timelines || s.stems !== p.stems || s.effects !== p.effects || s.past !== p.past || s.future !== p.future) bumpCommandTick();
    }),
    useTimeline.subscribe((s, p) => {
      if (s.clips !== p.clips || s.gap !== p.gap || s.range !== p.range || s.markInMs !== p.markInMs || s.markOutMs !== p.markOutMs || s.words !== p.words || s.snap !== p.snap || s.skim !== p.skim || s.showLoudness !== p.showLoudness || s.seam !== p.seam || s.lane !== p.lane || s.unlinked !== p.unlinked || s.showOverview !== p.showOverview || (s.pxPerSec === null) !== (p.pxPerSec === null)) bumpCommandTick();
    }),
    useSettings.subscribe((s, p) => {
      if (s.ffmpeg !== p.ffmpeg || s.claude !== p.claude || s.s !== p.s) bumpCommandTick();
    }),
    useUi.subscribe((s, p) => {
      if (s.tab !== p.tab || s.railOpen !== p.railOpen || s.density !== p.density) bumpCommandTick();
    }),
    useSoundPanel.subscribe((s, p) => {
      if (s.open !== p.open || s.tab !== p.tab || s.sound !== p.sound || s.effect !== p.effect) bumpCommandTick();
    }),
    // 換分頁之後，右上角哪一顆亮著要跟著變
    useDock.subscribe((s, p) => {
      if (s.back !== p.back) bumpCommandTick();
    }),
  ];
  return () => {
    installed = false;
    for (const u of uns) u();
  };
}
