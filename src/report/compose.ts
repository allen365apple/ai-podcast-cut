// 最後更新：2026-12-29 20:13（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：回報問題的內容怎麼組（畫面上看到的就是送出去的）
import type { Trouble } from "./log";
import { scrub } from "./scrub";

/** 跟收件口的上限一樣（scripts/notes-inbox/worker.js）。 */
export const TITLE_MAX = 120;
export const TEXT_MAX = 6000;

/** 「macOS・Edge 143」。認不出來的就不寫。 */
export function machine(ua: string): string {
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  const b = /Edg\/(\d+)/.exec(ua) ?? /Firefox\/(\d+)/.exec(ua) ?? /Chrome\/(\d+)/.exec(ua) ?? /Version\/(\d+).*Safari/.exec(ua);
  const name = !b ? "" : b[0].startsWith("Edg") ? "Edge" : b[0].startsWith("Fire") ? "Firefox" : b[0].startsWith("Chrome") ? "Chrome" : "Safari";
  return [os, name && `${name} ${b![1]}`].filter(Boolean).join("・");
}

const ago = (ms: number) => (ms < 60_000 ? "不到一分鐘前" : ms < 3_600_000 ? `${Math.floor(ms / 60_000)} 分鐘前` : `${Math.floor(ms / 3_600_000)} 小時前`);

export interface Extras {
  version: string;
  machine: string;
  /** 回報的人自己填的稱呼；可以空白。 */
  name: string;
  /** 要附上的錯誤；使用者取消就給空的。 */
  troubles: readonly Trouble[];
  now: number;
  /** 專案和音檔的名字，要遮掉。 */
  names: readonly string[];
}

/** 自動附上的那幾行。 */
export function extras(o: Extras): string {
  const lines = [`版本：${o.version}`, o.machine && `電腦：${o.machine}`, o.name.trim() && `回報的人：${o.name.trim().slice(0, 40)}`].filter(Boolean);
  const errors = [...o.troubles].reverse().map((x) => `${ago(o.now - x.at)}　${scrub(x.text, o.names).replace(/`{3,}/g, "'''").replace(/\s*\n\s*/g, " ")}`);
  return [lines.map((x) => `- ${x}`).join("\n"), errors.length ? `最近的錯誤訊息：\n\n\`\`\`\n${errors.join("\n")}\n\`\`\`` : ""].filter(Boolean).join("\n\n");
}

export const bodyOf = (text: string, extra: string): string => `${text.trim()}\n\n---\n\n${extra}`;
