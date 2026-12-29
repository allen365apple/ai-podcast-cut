// 最後更新：2026-12-29 20:31（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：回報分成幾欄（關於、本來應該、實際上…），可以附上最近的對話（不含引用的逐字稿）
import { textOf, type Msg } from "../assistant/record";
import type { Trouble } from "./log";
import { scrub } from "./scrub";

/** 跟收件口的上限一樣（scripts/notes-inbox/worker.js）。 */
export const TITLE_MAX = 120;
export const TEXT_MAX = 6000;
/** AI 填的每一欄最多幾個字；附上的對話最多幾個字（從最近的往回留）。 */
export const FIELD_MAX = 300;
export const TALK_MAX = 4000;
export const TURNS_MAX = 5;

export const KIND_LABEL = { bug: "壞了", confusing: "看不懂", missing: "少了功能", other: "其他" } as const;
export type Kind = keyof typeof KIND_LABEL;

/** AI 寫的回報。 */
export interface Draft {
  kind: Kind;
  about: string;
  expected: string;
  actual: string;
  workaround: string;
  /** 問題發生在最近幾輪對話裡。 */
  turns: number;
}

export const titleOf = (d: Draft): string => `${d.about}：${d.actual.split("\n")[0]}`.slice(0, 80);

/** 卡片上的每一欄；空的不列。標籤是翻譯的 key。 */
export const fieldsOf = (d: Draft): { label: string; value: string }[] =>
  [
    { label: "種類", value: KIND_LABEL[d.kind] },
    { label: "關於", value: d.about },
    { label: "本來應該", value: d.expected },
    { label: "實際上", value: d.actual },
    { label: "後來怎麼做", value: d.workaround },
  ].filter((x) => x.value);

export const draftText = (d: Draft): string => fieldsOf(d).map((x) => `**${x.label}**：${x.value}`).join("\n\n");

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

/** 到 msgId 為止最近幾輪的對話，只有兩邊講的話，不含 AI 查到的資料。太長就從前面省略。 */
export function talkOf(messages: readonly Msg[], msgId: string, turns: number, names: readonly string[]): string {
  const end = messages.findIndex((m) => m.id === msgId);
  const lines: string[] = [];
  let left = TALK_MAX;
  for (let i = end, n = 0; i >= 0 && n < turns; i--) {
    const m = messages[i];
    if (m.role === "user") n++;
    // 引用的（>）是逐字稿，節目內容不附
    const said = scrub(textOf(m).replace(/(?:^>.*(?:\n|$))+/gm, "〈引用的逐字稿〉\n").trim(), names, true);
    if (!said) continue;
    const line = `${m.role === "user" ? "使用者" : "AI"}：${said}`;
    if (line.length > left) {
      lines.unshift("（前面太長，省略）");
      break;
    }
    left -= line.length;
    lines.unshift(line);
  }
  return lines.join("\n\n");
}

const quoted = (s: string) => s.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n");

export const bodyOf = (text: string, extra: string, talk = ""): string => [text.trim(), "---", extra, talk && `最近的對話：\n\n${quoted(talk)}`].filter(Boolean).join("\n\n");
