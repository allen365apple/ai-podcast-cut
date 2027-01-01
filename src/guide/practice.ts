// 最後更新：2027-01-02 06:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：換課、離開練習場時，示範到一半的先停下來
import { api, errMessage } from "../api";
import { basisOf, normalizeOutline } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { loadProject, flushProject } from "../commands/appActions";
import { needsIdle } from "../commands/guards";
import { pause, seek } from "../engine/player";
import { t } from "../i18n";
import { useChat } from "../store/chat";
import { useDialogs } from "../store/dialogs";
import { useDock, type Layout } from "../store/dock";
import { useEdits } from "../store/edits";
import { useOutline } from "../store/outline";
import { useProject } from "../store/project";
import { useSoundPanel } from "../store/soundPanel";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { useUi } from "../store/ui";
import { ORDER } from "../tracks/sections";
import { clipId, newTimeline, sectionId } from "../tracks/model";
import { toast } from "../ui";
import { keepPlayhead, restorePlayhead, settled } from "../web/window";
import demo from "./demo.json";
import { practicing, usePractice } from "./flag";
import { buildTranscript, clipOf, pickWindow, type Chapter } from "./material";
import { stopShow } from "./show";

interface Habits {
  layout: Layout;
  ui: Pick<ReturnType<typeof useUi.getState>, "textSize" | "textGap" | "textView" | "railOpen" | "aiOpen">;
  sound: boolean;
  effect: boolean;
}
interface Session {
  /** 原本在剪的專案；null = 本來就沒開。 */
  from: string | null;
  mediaId: string;
  transcript: Transcript;
  chapters: Chapter[];
}

const HABITS = "aicut:guide:before";
let now: Session | null = null;
let moving = false;

export const practiceMedia = (): string | null => now?.mediaId ?? null;

// ---- 版面、字級：練習會動到，練完放回原樣 ----

function keepHabits(): void {
  const { textSize, textGap, textView, railOpen, aiOpen } = useUi.getState();
  const { sound, effect } = useSoundPanel.getState();
  const h: Habits = { layout: useDock.getState().layout, ui: { textSize, textGap, textView, railOpen, aiOpen }, sound, effect };
  try {
    localStorage.setItem(HABITS, JSON.stringify(h));
  } catch {
    /* 停用儲存：練完維持練習時的樣子 */
  }
}

/** 放回練習前的版面和字級。練到一半就重新整理的，下次打開時也靠它。 */
export function bringHabits(): void {
  try {
    const raw = localStorage.getItem(HABITS);
    if (!raw) return;
    localStorage.removeItem(HABITS);
    const h = JSON.parse(raw) as Habits;
    useDock.getState().set(() => h.layout);
    const ui = useUi.getState();
    ui.setTextSize(h.ui.textSize);
    ui.setTextGap(h.ui.textGap);
    ui.setTextView(h.ui.textView);
    ui.setRailOpen(h.ui.railOpen);
    ui.setAiOpen(h.ui.aiOpen);
    const p = useSoundPanel.getState();
    for (const k of ["sound", "effect"] as const) if (p[k] !== h[k]) p.toggle(k);
    // 開關面板會把它疊到最上面，最後再放一次，前後順序才跟原本一樣
    useDock.getState().set(() => h.layout);
    useDock.getState().keep();
  } catch {
    /* 壞掉就不動 */
  }
}

// ---- 內容 ----

interface Material {
  path: string;
  transcript: Transcript;
  chapters: Chapter[];
}

/** 自己的錄音已經有逐字稿就切一小段來練，沒有就用內建的示範。 */
async function material(): Promise<Material> {
  const { media, activeMediaId } = useProject.getState();
  const main = media.find((m) => m.id === activeMediaId);
  const tr = main && useTranscript.getState().byMedia[main.id];
  const w = tr && pickWindow(tr);
  if (main && tr && w) {
    try {
      const path = await api.mediaClip(main.path, main.fingerprint, w.startMs, w.endMs);
      return { path, ...clipOf(tr, w) };
    } catch {
      /* 原檔搬走了：用示範的 */
    }
  }
  return { path: await api.practiceAudio(), transcript: buildTranscript(demo.sentences, demo.durationMs), chapters: demo.chapters };
}

/** 回到剛進來的樣子：切成四段、四個顏色。每一課開始時都會做，前一課剪壞了也沒關係。 */
export function resetPractice(): void {
  stopShow();
  if (!now) return;
  const { mediaId, transcript, chapters } = now;
  const tl = newTimeline(mediaId, transcript.durationMs);
  const sections = chapters.map((c, i) => ({ id: sectionId(), startMs: c.startMs, endMs: c.endMs, color: ORDER[i % ORDER.length], title: c.title }));
  tl.tracks[0] = { ...tl.tracks[0], clips: chapters.map((c) => ({ id: clipId(), mediaId, inMs: c.startMs, outMs: c.endMs, startMs: c.startMs })) };
  useEdits.getState().clear(mediaId);
  useEdits.getState().load(mediaId, { timeline: tl, sections });
  const parts = chapters.map((c, i) => ({ title: c.title || t("第 {n} 段", { n: i + 1 }), summary: "", from: Math.max(0, transcript.sentences.findIndex((s) => s.endMs > c.startMs)), points: [] }));
  useOutline.getState().load(mediaId, normalizeOutline({ parts }, transcript, { basis: basisOf(sections, transcript) }));
  const view = useTimeline.getState();
  view.clearSelection();
  view.setNaming(null);
  if (view.pxPerSec !== null) view.toggleFit();
  pause();
  seek(0);
}

// ---- 進、出 ----

export async function enterPractice(): Promise<boolean> {
  if (practicing()) return true;
  if (moving) return false;
  const idle = needsIdle();
  const why = idle.ok ? (useChat.getState().running ? t("AI 還在回，等它說完") : "") : t(idle.why);
  if (why) {
    toast.info(why);
    return false;
  }
  moving = true;
  try {
    pause();
    if (!(await settled(flushProject))) {
      toast.error(t("還沒存好，請再按一次"));
      return false;
    }
    const m = await material();
    keepPlayhead();
    keepHabits();
    const from = useProject.getState().path;
    useDialogs.getState().closeAll();
    // 從這一行開始，存檔和各種紀錄都不理手上的專案
    usePractice.setState({ on: true });
    useProject.getState().newProject();
    const id = await useProject.getState().openMedia(m.path);
    now = { from, mediaId: id, transcript: m.transcript, chapters: m.chapters };
    useTranscript.getState().setTranscript(id, m.transcript);
    useProject.getState().updateMedia(id, { analysis: "ready" });
    useProject.getState().setName(t("練習場"));
    useUi.getState().setRailOpen(true);
    useUi.getState().setAiOpen(false);
    useDock.getState().reset();
    resetPractice();
    return true;
  } catch (e) {
    toast.error(errMessage(e));
    if (practicing()) await leave(useProject.getState().path ?? now?.from ?? null);
    return false;
  } finally {
    moving = false;
  }
}

async function leave(from: string | null): Promise<void> {
  stopShow();
  pause();
  const id = now?.mediaId;
  now = null;
  useDialogs.getState().closeAll();
  // 先清空再放開：順序反過來，練習的內容會被當成新專案存起來
  useProject.getState().newProject();
  if (id) {
    useEdits.getState().clear(id);
    useTranscript.getState().setTranscript(id, null);
    useOutline.getState().load(id, null);
  }
  usePractice.setState({ on: false });
  bringHabits();
  if (!from) return;
  await loadProject(from).catch((e) => toast.error(errMessage(e)));
  restorePlayhead(from);
}

/** 離開練習場，接回原本的專案。`to: null` = 接著要開別的，不用接回來。 */
export async function leavePractice(back = true): Promise<void> {
  if (!practicing() || moving) return;
  moving = true;
  try {
    await leave(back ? (now?.from ?? null) : null);
  } finally {
    moving = false;
  }
}
