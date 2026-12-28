// 最後更新：2026-12-29 03:13（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：存好才交棒、記住播放線這兩步開放給上架台那一頁共用
import { invoke } from "@tauri-apps/api/core";
import { heardMs, pause, seek } from "../engine/player";
import { isSaving, useProject } from "../store/project";
import { isWeb, useWebLink } from "./env";

/** 開獨立視窗時網址帶的記號（src-tauri/src/web.rs 的 WINDOW_QUERY）。 */
const WINDOW_QUERY = "?window";
/** 切換時記下播放線，新的那一頁接著用。 */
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

/** 停下來，記住播放線；之後接回來的剪輯頁從這裡繼續。 */
export function keepPlayhead(): void {
  pause();
  try {
    localStorage.setItem(AT_KEY, JSON.stringify({ path: useProject.getState().path, ms: Math.round(heardMs()) }));
  } catch {
    /* 停用儲存：只是播放線回到開頭 */
  }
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

/** 切換過來的那一頁：回到剛才的播放線。 */
export function restorePlayhead(path: string): void {
  const raw = localStorage.getItem(AT_KEY);
  if (!raw) return;
  localStorage.removeItem(AT_KEY);
  const at = JSON.parse(raw) as { path: string | null; ms: number };
  if (at.path !== path || !(at.ms > 0)) return;
  if (heardMs() === 0) seek(at.ms);
}
