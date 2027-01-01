// 最後更新：2027-01-02 04:46（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：在練習場的時候不存檔、不記錄

// 瀏覽器的分頁隨時可能被重新整理或關掉，所以瀏覽器版不等使用者按存檔：
// 一開檔就在設定資料夾建一份暫存專案，之後走原本的自動儲存。使用者按 Ctrl+S 才問要存成哪個檔。
import { api } from "../api";
import { enrichAnalysis } from "../pipeline/persist";
import { useJobs } from "../store/jobs";
import { isSaving, useProject } from "../store/project";
import { practicing } from "../guide/flag";
import { isWeb, useWebLink } from "./env";

const LAST_KEY = "aicut:web:last";
/** 媒體 id → 最近一次剪它的專案檔（暫存或正式的都算）。 */
const PROJECTS_KEY = "aicut:web:projects";
const DRAFT_DIR = "/web-drafts/";

export function isDraftPath(path: string | null | undefined): boolean {
  return !!path && path.replace(/\\/g, "/").includes(DRAFT_DIR);
}

/** 暫存檔的位置；`taken` 時加上時間，絕不蓋掉以前的暫存。 */
export function draftPath(configDir: string, mediaId: string, taken: boolean, now: number): string {
  return `${configDir}${DRAFT_DIR}${mediaId}${taken ? `-${now}` : ""}.aicut.json`;
}

function readMap(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(PROJECTS_KEY) ?? "{}");
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function remember(path: string | null, mediaId: string | undefined) {
  try {
    if (path) localStorage.setItem(LAST_KEY, path);
    else localStorage.removeItem(LAST_KEY);
    if (path && mediaId) localStorage.setItem(PROJECTS_KEY, JSON.stringify({ ...readMap(), [mediaId]: path }));
  } catch {
    /* 私密視窗 / 停用儲存：這次照用，只是下次接不回來 */
  }
}

async function exists(path: string): Promise<boolean> {
  return (await api.pathsExist([path]).catch(() => [false]))[0] === true;
}

/** 上次剪到一半的專案；沒有就回 null。 */
export async function lastSession(): Promise<string | null> {
  const p = localStorage.getItem(LAST_KEY);
  return p && (await exists(p)) ? p : null;
}

/** 這個音檔以前剪過的話，回那份專案檔。 */
export async function earlierProject(mediaPath: string): Promise<string | null> {
  const id = (await api.mediaProbe(mediaPath)).fingerprint.slice(0, 16);
  const known = readMap()[id];
  if (known && (await exists(known))) return known;
  // 換了瀏覽器就沒有上面那份紀錄，退回看預設的暫存位置
  const draft = draftPath((await api.appPaths()).config_dir, id, false, 0);
  return (await exists(draft)) ? draft : null;
}

let creating = false;
async function createDraft(): Promise<void> {
  const s = useProject.getState();
  if (creating || s.path || !s.media.length) return;
  creating = true;
  try {
    const dir = (await api.appPaths()).config_dir;
    const id = s.media[0].id;
    const taken = await exists(draftPath(dir, id, false, 0));
    // 等待的時候使用者可能已經自己存檔或開了別的專案
    const now = useProject.getState();
    if (!now.path && now.media[0]?.id === id) await now.saveTo(draftPath(dir, id, taken, Date.now()), enrichAnalysis);
  } finally {
    creating = false;
  }
}

/** 裝上自動暫存與離開提醒。回傳拆除函式。桌面版什麼都不做。 */
export function installWebSession(): () => void {
  if (!isWeb()) return () => {};
  const un = useProject.subscribe((s, prev) => {
    if (practicing()) return; // 練習的內容不留；上次剪到哪裡也不要被它蓋掉
    if (s.path !== prev.path || s.media[0]?.id !== prev.media[0]?.id) {
      if (s.path || !s.media.length) remember(s.path, s.media[0]?.id);
    }
    if (!s.path && s.media.length && s.dirty) void createDraft().catch(() => {});
  });
  const onLeave = (e: BeforeUnloadEvent) => {
    if (useWebLink.getState().state === "replaced") return; // 後端已經不收這一頁的東西
    if (practicing()) return;
    const busy = useJobs.getState().jobs.some((j) => j.status === "running" || j.status === "queued");
    const { dirty, path, saveTo } = useProject.getState();
    if (dirty || isSaving() || busy) e.preventDefault();
    // 先送出去：檔案是寫好才換上的，來不及也不會寫壞
    if (dirty && path) void saveTo(path, enrichAnalysis).catch(() => {});
  };
  window.addEventListener("beforeunload", onLeave);
  return () => {
    un();
    window.removeEventListener("beforeunload", onLeave);
  };
}
