// 最後更新：2026-12-25 22:40（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：把提示文字拆成名稱、快捷鍵、說明三段
import { formatShortcut } from "../commands/shortcut";

export interface Tip {
  name: string;
  keys?: string;
  more?: string;
}

const KEY = "(?:(?:Ctrl|Shift|Alt)\\+|[⌃⌥⇧⌘])*(?:[A-Za-z0-9/\\\\[\\],.=+\\-]|Space|Enter|Esc|Delete|Home|End|Tab|F\\d{1,2}|[←→↑↓⌫⌦])";
const WITH_KEY = new RegExp(`^(.+?)（(${KEY})）\\s*(.*)$`, "s");
const LEAD = /^[\s—:：·。]+/;

/** 「剪掉這段（Delete）」→ 名稱＋快捷鍵；「只保留這段（頭尾剪掉）」→ 名稱＋說明。 */
export function splitTip(text: string, mac?: boolean): Tip {
  const s = text.trim();
  const k = WITH_KEY.exec(s);
  if (k) {
    const keys = /[⌃⌥⇧⌘⌫⌦]/.test(k[2]) ? k[2] : formatShortcut(k[2], mac);
    return { name: k[1], keys, more: k[3].replace(LEAD, "") || undefined };
  }
  const line = s.indexOf("\n");
  if (line > 0) return { name: s.slice(0, line), more: s.slice(line + 1).trim() || undefined };
  const p = /^([^（]+)（(.+)）$/s.exec(s);
  if (p) return { name: p[1], more: p[2] };
  const d = /^(.{1,16}?)(?: —— |：)(.{8,})$/s.exec(s);
  if (d) return { name: d[1], more: d[2] };
  return { name: s };
}
