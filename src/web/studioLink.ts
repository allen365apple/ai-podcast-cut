// 最後更新：2026-12-30 17:02（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6；T3 Code）
// 修改摘要：多兩種說明：Claude Code 太舊、Codex 有個人規則檔
import { api, type StudioLink } from "../api";

let linked = false;
/** 有沒有連接工作台。按「上架」的當下就要知道（瀏覽器只准在那一刻開新分頁），所以先記著。 */
export const isLinked = (): boolean => linked;
export const noteLink = (s: StudioLink): void => void (linked = !!s.host && s.phase !== "revoked");
/** 打開剪輯台時問一次。舊的主程式沒有這個功能，就當沒連接。 */
export const lookAtLink = (): Promise<void> => api.studioLinkStatus().then(noteLink, () => {});

/** 連接碼會連到哪個網站；不是連接碼回 null。真正的檢查在主程式（studio_link.rs）。 */
export function linkHost(code: string): string | null {
  let u: URL;
  try {
    u = new URL(code.trim());
  } catch {
    return null;
  }
  const own = u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  if (!(u.protocol === "https:" || own) || u.username || u.password) return null;
  return /^#[\w-]{8,40}$/.test(u.hash) ? u.host : null;
}

const PROBLEM: Record<NonNullable<StudioLink["problem"]>, string> = {
  login: "上面選的 AI 還沒登入，登入後會自動開始",
  engine: "這裡只能用 Claude 或 ChatGPT 的訂閱，請在上面換一個",
  busy: "剪輯台正在忙，忙完再接工作",
  cap: "今天接的工作到上限了，明天繼續",
  old: "Claude Code 太舊，更新後會自動開始",
  rules: "你的 Codex 有個人規則（AGENTS.md），會混進文案，請在上面改用 Claude",
};

const WORKING: Record<string, string> = {
  generate: "正在寫文案",
  regenerate: "正在重寫文案",
  cover_plan: "正在排封面",
  cover_check: "正在檢查封面",
  mention_links: "正在找連結",
  split_title: "正在切標題",
};

/** 狀態底下那一行（繁中原文，顯示時再翻）。沒事就不顯示。 */
export function linkNote(s: StudioLink): string | null {
  if (s.phase === "off" || s.phase === "revoked") return null;
  const now = s.working.map((w) => WORKING[w]).find(Boolean);
  return now ?? (s.problem ? PROBLEM[s.problem] : null);
}
