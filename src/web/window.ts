// 最後更新：2027-01-02 04:46（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：練習場沒有東西要存，換頁、更新不用等
import { invoke } from "@tauri-apps/api/core";
import { heardMs, pause, seek } from "../engine/player";
import { usePlayback } from "../store/playback";
import { isSaving, useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { practicing } from "../guide/flag";
import { isWeb, useWebLink } from "./env";

/** 開獨立視窗時網址帶的記號（src-tauri/src/web.rs 的 WINDOW_QUERY）。 */
const WINDOW_QUERY = "?window";
/** 離開時記下剪到哪裡，新的那一頁接著用。 */
const AT_KEY = "aicut:web:at";
const SAVE_WAIT_MS = 8000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 能開獨立視窗的瀏覽器；認不得（Safari、Firefox）回 null。 */
export function appBrowser(ua: string, brave: boolean): "edge" | "chrome" | "brave" | null {
  if (!/Macintosh/.test(ua) || /OPR\/|Vivaldi/.test(ua)) return null;
  if (/ Edg\//.test(ua)) return "edge";
  if (brave) return "brave";
  return / Chrome\//.test(ua) ? "chrome" : null;
}

const browser = () => (isWeb() ? appBrowser(navigator.userAgent, "brave" in navigator) : null);

export const canSwitchWindow = (): boolean => browser() !== null;

export function isAppWindow(): boolean {
  return isWeb() && (location.search === WINDOW_QUERY || window.matchMedia("(display-mode: standalone)").matches);
}

/** 等到手上的修改都寫進檔案；新的那一頁是從檔案接著剪的。 */
export async function settled(flush: () => Promise<void>): Promise<boolean> {
  if (practicing()) return true;
  const end = Date.now() + SAVE_WAIT_MS;
  while (Date.now() < end) {
    const s = useProject.getState();
    if (!isSaving()) {
      if (!s.media.length || (!s.dirty && s.path)) return true;
      if (s.path) {
        await flush();
        continue;
      }
    }
    await sleep(100); // 正在存，或自動暫存檔還沒建好
  }
  return false;
}

/** 換頁前剪到哪裡：播放線、時間軸放多大與捲到哪、入點出點。 */
export interface Place {
  path: string;
  ms: number;
  view?: Pick<ReturnType<typeof useTimeline.getState>, "pxPerSec" | "zoomed" | "viewStartMs" | "viewTop" | "markInMs" | "markOutMs">;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const numOr = (v: unknown) => (num(v) ? v : null);

/** 讀回來的紀錄；是別的專案的、壞掉的就不用。 */
export function readPlace(raw: string | null, path: string): Place | null {
  try {
    const p = JSON.parse(raw ?? "null") as Partial<Place> | null;
    if (!p || p.path !== path || !num(p.ms)) return null;
    const v = p.view;
    if (!v || typeof v !== "object") return { path, ms: p.ms };
    const px = numOr(v.pxPerSec);
    return {
      path,
      ms: p.ms,
      view: { pxPerSec: px || null, zoomed: numOr(v.zoomed) || null, viewStartMs: numOr(v.viewStartMs) ?? 0, viewTop: numOr(v.viewTop) ?? 0, markInMs: numOr(v.markInMs), markOutMs: numOr(v.markOutMs) },
    };
  } catch {
    return null;
  }
}

/** 記住剪到哪裡；之後接回來的剪輯頁從這裡繼續。 */
function keepPlace(): void {
  const { path } = useProject.getState();
  if (!path) return; // 專案還沒讀進來：不要用空的蓋掉上一次記的
  const { pxPerSec, zoomed, viewStartMs, viewTop, markInMs, markOutMs } = useTimeline.getState();
  const place: Place = { path, ms: Math.round(heardMs()), view: { pxPerSec, zoomed, viewStartMs, viewTop, markInMs, markOutMs } };
  try {
    localStorage.setItem(AT_KEY, JSON.stringify(place));
  } catch {
    /* 停用儲存：只是回到開頭 */
  }
}

/** 停下來，記住剪到哪裡。 */
export function keepPlayhead(): void {
  pause();
  keepPlace();
}

/** 剪輯台這一頁不管怎麼離開（更新、重新整理、關掉）都記住剪到哪裡。回傳拆除函式。 */
export function installPlace(): () => void {
  if (!isWeb()) return () => {};
  // 已經交棒給別頁的不記：那一頁可能已經剪到別的地方了
  const onHide = () => useWebLink.getState().state !== "replaced" && keepPlace();
  window.addEventListener("pagehide", onHide);
  return () => window.removeEventListener("pagehide", onHide);
}

/** 換上新版的介面。先存好才換；沒存好就不換，回 false。 */
export async function reloadForUpdate(flush: () => Promise<void>): Promise<boolean> {
  if (!(await settled(flush))) return false;
  location.reload();
  return true;
}

/** 換成另一種視窗，這一頁交棒之後自己關掉。沒存好就不換，回 false。 */
export async function switchWindow(flush: () => Promise<void>): Promise<boolean> {
  if (!(await settled(flush))) return false;
  keepPlayhead();
  // 新的那一頁接上之後，後端才會通知這一頁停用；那時再關，中間出錯也還有這一頁
  const un = useWebLink.subscribe((s) => {
    if (s.state !== "replaced") return;
    un();
    window.close(); // 瀏覽器不准關的話，會留在「可以直接關掉」的說明
  });
  try {
    await invoke("web_window", { browser: browser(), app: !isAppWindow() });
  } catch (e) {
    un();
    throw e;
  }
  return true;
}

/** 接回來的那一頁：播放線、時間軸大小與位置、入點出點都回到剛才的樣子。 */
export function restorePlayhead(path: string): void {
  const p = readPlace(localStorage.getItem(AT_KEY), path);
  if (!p) return;
  localStorage.removeItem(AT_KEY);
  // 讀檔的時候人已經自己動過了就不搶。不能看播放線是不是 0：開頭剪掉的專案一讀進來就不在 0
  const { jumps, playing } = usePlayback.getState();
  if (jumps > 0 || playing) return;
  if (p.ms > 0) seek(p.ms);
  if (!p.view) return;
  const { viewStartMs, viewTop, ...rest } = p.view;
  useTimeline.setState(rest);
  // 走原本的入口：視窗變小、內容變短時會夾在捲得到的範圍裡
  useTimeline.getState().setViewStart(viewStartMs);
  useTimeline.getState().setViewTop(viewTop);
}
