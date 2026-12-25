// 最後更新：2026-12-26 04:42（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：拿掉已經停用的功能
import { api, errMessage } from "../api";
import { MEDIA_EXTENSIONS } from "../brand";
import { t } from "../i18n";
import { runAnalyze } from "../pipeline/analyze";
import { enrichAnalysis } from "../pipeline/persist";
import { seekBy, seekTo } from "../preview/playerRef";
import { nextShuttle } from "../preview/shuttle";
import { defaultProjectFileName } from "../project/format";
import { useDecisions } from "../store/decisions";
import { openDialog, type SettingsFocus } from "../store/dialogs";
import { usePlayback } from "../store/playback";
import { selectActiveMedia, useProject } from "../store/project";
import { useSettings } from "../store/settings";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { clearSelection, cutSelection, restoreSelection } from "../timeline/selectionActions";
import { cutClips, cutToEditPoint, selectAllClips, selectClipAt } from "../timeline/clipActions";
import { bladeAt, liftSelection } from "../timeline/trimActions";
import { pickOpenFile, pickSaveFile, toast, uiConfirm } from "../ui";
import { isWeb } from "../web/env";
import { earlierProject, isDraftPath } from "../web/session";
import { switchWindow } from "../web/window";

/**
 * App 層的動作：從 App.tsx 的 closure 搬出來的 module 函式。
 * 它們只碰 store / api / toast / t，不需要 React；指令表、快捷鍵、面板、MCP 都直接呼叫。
 */

/** 最近開啟（設定檔，最多 10 筆）。 */
export function rememberRecent(path: string): void {
  const st = useSettings.getState();
  const next = [path, ...st.s.recent_projects.filter((p) => p !== path)].slice(0, 10);
  void st.save({ recent_projects: next });
}

export function isAudioPath(p: string): boolean {
  const ext = p.split(".").pop()?.toLowerCase() ?? "";
  return MEDIA_EXTENSIONS.includes(ext);
}

export async function openMedia(path?: string): Promise<void> {
  try {
    const p = path ?? (await pickOpenFile([{ name: t("音訊 / 影片"), extensions: MEDIA_EXTENSIONS }]));
    if (!p) return;
    if (p.endsWith(".aicut.json")) {
      await loadProject(p);
      rememberRecent(p);
      return;
    }
    // 瀏覽器版會自動暫存：同一個音檔剪過就接著剪，不要從頭來
    if (isWeb() && !useProject.getState().media.length) {
      const earlier = await earlierProject(p);
      if (earlier) {
        await loadProject(earlier);
        rememberRecent(p);
        return;
      }
    }
    await useProject.getState().openMedia(p);
    rememberRecent(p);
  } catch (e) {
    toast.error(errMessage(e));
  }
}

/** 手上這份還沒寫進檔案的修改先寫進去（自動儲存有 2 秒的延遲）。 */
async function flushProject(): Promise<void> {
  const s = useProject.getState();
  if (s.dirty && s.path) await s.saveTo(s.path, enrichAnalysis);
}

export async function loadProject(path: string): Promise<void> {
  const cur = useProject.getState();
  if (cur.path === path) return; // 已經開著
  await flushProject();
  // 逐字稿與剪輯依媒體 id 存在各自的 store。同一個音檔的另一份專案如果不先清掉，
  // 畫面會留著舊的剪輯，兩秒後的自動儲存就把它寫進剛打開的這個檔。
  await cur.loadFrom(path, (f) => {
    for (const m of f.media) {
      useTranscript.getState().setTranscript(m.id, null);
      useDecisions.getState().clear(m.id);
    }
  });
}

/** 瀏覽器版：一般分頁與獨立視窗互換。 */
export async function switchWebWindow(): Promise<void> {
  try {
    if (!(await switchWindow(flushProject))) toast.error(t("還沒存好，請再按一次"));
  } catch (e) {
    toast.error(errMessage(e));
  }
}

export async function newProject(): Promise<void> {
  try {
    await flushProject();
    useProject.getState().newProject();
  } catch (e) {
    toast.error(errMessage(e));
  }
}

export async function saveProject(opts?: { as?: boolean }): Promise<void> {
  const st = useProject.getState();
  try {
    // 暫存檔不算使用者存的檔：第一次按存檔要問放哪裡
    let target = opts?.as || isDraftPath(st.path) ? null : st.path;
    if (!target) {
      const media = selectActiveMedia(st);
      const name = defaultProjectFileName(media?.name ?? null);
      const dir = media?.path.match(/^.*[\\/]/)?.[0] ?? "";
      target = await pickSaveFile(dir + name, [{ name: t("AI Podcast Cut 專案"), extensions: ["json"] }]);
      if (!target) return;
    }
    await st.saveTo(target, enrichAnalysis);
    rememberRecent(target);
    toast.success(t("已儲存"));
  } catch (e) {
    toast.error(errMessage(e));
  }
}

export function openSettings(focus: SettingsFocus = null): void {
  openDialog("settings", { focus });
}

/** 所有「分析」入口共用的前置檢查：缺 ffmpeg 就不動手，直接帶到該設定欄位。 */
export function analyzeWithPreflight(mediaId?: string, subtitlePath?: string): void {
  const id = mediaId ?? useProject.getState().activeMediaId;
  if (!id) return;
  const st = useSettings.getState();
  if (st.ffmpeg && !st.ffmpeg.found) {
    toast.error(t("找不到 ffmpeg，先到設定指定路徑"));
    openSettings("ffmpeg");
    return;
  }
  void runAnalyze(id, { subtitlePath }).catch(() => {});
}

/** 匯入現成的逐字稿（SRT / VTT），取代「重新辨識」那一步。 */
export async function importTranscript(): Promise<void> {
  const media = selectActiveMedia(useProject.getState());
  if (!media) return;
  const p = await pickOpenFile([{ name: t("字幕檔（SRT / VTT）"), extensions: ["srt", "vtt"] }]);
  if (!p) return;
  if (media.analysis === "ready" && !(await uiConfirm(t("這一集已經有逐字稿，要換成匯入的這一份嗎？")))) return;
  analyzeWithPreflight(media.id, p);
}

export function openRender(range?: { startMs: number; endMs: number } | null): void {
  openDialog("render", { range: range ?? null, reel: null, reelBed: null });
}

/** Delete：剪掉選取的片段或範圍，後面自動接上。 */
export function deleteKey(): void {
  if (useTimeline.getState().clips.length) cutClips();
  else cutSelection();
}

export function restoreWithToast(): void {
  if (!restoreSelection()) toast.info(t("這裡沒有剪掉的東西"));
}

// ---- 播放線 / 標記 ----

export function shuttle(key: "J" | "K" | "L", opts: { slow: boolean }): void {
  const pb = usePlayback.getState();
  const next = nextShuttle(pb.shuttle, key, { slow: opts.slow });
  pb.setShuttle(next);
}

export function nudge(ms: number): void {
  seekBy(ms);
}

export function markIn(): void {
  const ms = usePlayback.getState().currentMs;
  useTimeline.getState().markIn(ms);
}

export function markOut(): void {
  const ms = usePlayback.getState().currentMs;
  useTimeline.getState().markOut(ms);
}

export function gotoIn(): void {
  const sel = useTimeline.getState().selection;
  if (sel) seekTo(sel.startMs);
}

export function gotoOut(): void {
  const sel = useTimeline.getState().selection;
  if (sel) seekTo(sel.endMs);
}

export function addMarkerAtPlayhead(kind: "standard" | "chapter" | "todo"): void {
  const id = useProject.getState().activeMediaId;
  if (!id) return;
  const ms = usePlayback.getState().currentMs;
  useDecisions.getState().addMarker(id, ms, kind);
}

export function stepMarker(dir: 1 | -1): void {
  const id = useProject.getState().activeMediaId;
  if (!id) return;
  const list = (useDecisions.getState().markers[id] ?? []).slice().sort((a, b) => a.ms - b.ms);
  if (!list.length) return;
  const cur = usePlayback.getState().currentMs;
  const next = dir > 0 ? list.find((m) => m.ms > cur + 5) : [...list].reverse().find((m) => m.ms < cur - 5);
  if (next) seekTo(next.ms);
}

/** 切在播放線正下方，不吸附：線畫在哪裡就切在哪裡。 */
export function bladeWithToast(): void {
  if (!bladeAt(usePlayback.getState().currentMs)) toast.info(t("這裡切不了"));
}

export function cutToEditPointWithToast(side: "before" | "after"): void {
  if (!cutToEditPoint(side)) toast.info(t("這一側沒有東西可以剪"));
}

export function selectClipAtPlayhead(): void {
  selectClipAt(usePlayback.getState().currentMs);
}

export function toggleSnapWithToast(): void {
  useTimeline.getState().toggleSnap();
}

export function liftWithToast(): void {
  if (!liftSelection()) toast.info(t("先選一段再提起"));
}

export const selectAll = selectAllClips;

export { clearSelection };

export function openPath(path: string): void {
  void api.openPath(path).catch((e) => toast.error(errMessage(e)));
}
