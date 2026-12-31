// 最後更新：2026-12-31 05:18（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：「帶我去」的卡片放在回答最下面
// 只管畫面：對話紀錄裡一則回答還是一則（純函式，測得到）。
import { markdown, type Token } from "./markdown";
import type { Part } from "./record";

export type Step = Extract<Part, { kind: "step" }>;
export type Item =
  | { kind: "say"; key: string; tokens: Token[]; size: number }
  /** 查資料、用剪輯台以外的工具。live＝還在查，先不收成一行。 */
  | { kind: "steps"; key: string; steps: Step[]; live: boolean }
  /** 這一則改到剪輯的每一筆，整則只有一張。 */
  | { kind: "changes"; key: string; edits: Step[] }
  | Extract<Part, { kind: "pick" | "report" | "undo" }> & { key: string }
  /** 「帶我去」：一則裡的全部排在一起。 */
  | { kind: "spots"; key: string; spots: Extract<Part, { kind: "spot" }>[] };

const SOLID = new Set(["list", "table", "code", "blockquote", "html"]);
const LEADS_IN = /[：:]\s*(?:\*\*)?\s*$/;

/**
 * 一段文字拆成幾則：一個段落一則。小標跟著下面那一段；「有這幾個：」跟著它的清單、表格，不拆開。
 */
export function bubblesOf(text: string): Token[][] {
  const out: Token[][] = [];
  let last: Token | null = null;
  for (const x of markdown(text)) {
    if (x.type === "space" || x.type === "def") continue;
    if (x.type === "hr") {
      last = null;
      continue;
    }
    const joins = last && (last.type === "heading" || (SOLID.has(x.type) && last.type === "paragraph" && LEADS_IN.test(last.raw)));
    if (joins) out[out.length - 1].push(x);
    else out.push([x]);
    last = x;
  }
  return out;
}

/** 超過這麼多字的段落才切；切開的每一則大約這麼長，太短的跟著前一則。 */
const LONG = 72;
const FILL = 52;
const TINY = 12;
const OPENS = "「『（(《“";
const CLOSES = "」』）)》”";

/** 長段落在句號切開。引號、括號、粗體、連結裡面不切；切出來的接回去跟原本一字不差。 */
export function shorter(tokens: readonly Token[]): Token[][] {
  const last = tokens[tokens.length - 1];
  if (last?.type !== "paragraph" || last.raw.trim().length <= LONG) return [[...tokens]];
  // 一句一句
  const lines: Token[][] = [[]];
  let depth = 0;
  for (const x of (last.tokens ?? []) as Token[]) {
    const plain = x.type === "text" && !("tokens" in x && x.tokens) && x.raw === x.text;
    let from = 0;
    [...x.raw].reduce((at, c) => {
      const end = at + c.length;
      if (OPENS.includes(c)) depth++;
      else if (CLOSES.includes(c)) depth = Math.max(0, depth - 1);
      if (plain && depth === 0 && /[。！？]/.test(c) && !/^[。！？」』）)》”]/.test(x.raw.slice(end))) {
        lines[lines.length - 1].push({ ...x, raw: x.raw.slice(from, end), text: x.raw.slice(from, end) } as Token);
        lines.push([]);
        from = end;
      }
      return end;
    }, 0);
    if (from < x.raw.length) lines[lines.length - 1].push(from ? ({ ...x, raw: x.raw.slice(from), text: x.raw.slice(from) } as Token) : x);
  }
  const rawOf = (list: readonly Token[]) => list.map((x) => x.raw).join("");
  const packs: Token[][] = [];
  for (const line of lines.filter((l) => l.length)) {
    const now = packs[packs.length - 1];
    const size = rawOf(line).trim().length;
    if (now && (size < TINY || rawOf(now).length + size <= FILL)) now.push(...line);
    else packs.push([...line]);
  }
  // 落在一則最前面的換行不用畫
  const trim = (list: Token[]) => list.slice(Math.max(0, list.findIndex((x) => x.type !== "br" && x.raw.trim() !== "")));
  const out = packs.map((p): Token[] => [{ ...last, raw: rawOf(p), text: rawOf(p), tokens: trim(p) } as Token]);
  return out.length ? [[...tokens.slice(0, -1), ...out[0]], ...out.slice(1)] : [[...tokens]];
}

/** 還在打字的那一段：寫完的才先給，最後一則寫到一半就不算。 */
function finished(text: string, all: Token[][]): Token[][] {
  const tail = all[all.length - 1]?.slice(-1)[0];
  const done = /\n[ \t]*\n\s*$/.test(text) && tail?.type === "paragraph" && !LEADS_IN.test(tail.raw);
  return done ? all : all.slice(0, -1);
}

/** 一則回答的每一格 → 畫面上由上到下的東西。`live` = AI 還在回。 */
export function itemsOf(parts: readonly Part[], live: boolean): Item[] {
  const out: Item[] = [];
  const edits: Step[] = [];
  const spots: Extract<Part, { kind: "spot" }>[] = [];
  let says = 0;
  let group: Extract<Item, { kind: "steps" }> | null = null;
  /** 改了剪輯的小卡放在最後一次動手的地方。 */
  let cardAt = 0;
  parts.forEach((p, i) => {
    if (p.kind === "spot") return void (spots.some((x) => x.key === p.key) || spots.push(p));
    if (p.kind === "step") {
      if (p.edit) {
        edits.push(p);
        cardAt = out.length;
      } else if (group) group.steps.push(p);
      else out.push((group = { kind: "steps", key: `s${i}`, steps: [p], live }));
      return;
    }
    // 開始講話了：前面那一組就是查完了
    if (group) group.live = false;
    group = null;
    if (p.kind !== "text") return void out.push({ ...p, key: p.kind === "report" ? p.id : p.kind });
    const all = bubblesOf(p.text);
    const ready = live && i === parts.length - 1 ? finished(p.text, all) : all;
    for (const tokens of ready.flatMap(shorter)) out.push({ kind: "say", key: `t${says++}`, tokens, size: tokens.reduce((n, x) => n + x.raw.length, 0) });
  });
  if (edits.length) out.splice(cardAt, 0, { kind: "changes", key: "changes", edits });
  // 講完了才出現在最下面；還在講的時候畫面已經亮過一次了
  if (spots.length && !live) out.push({ kind: "spots", key: "spots", spots });
  return out;
}

/** 這一則出現之前「正在輸入」要多久：像有人在打字，但長的也不讓人多等。 */
export const typingMs = (x: Item): number => (x.kind === "say" ? Math.min(900, 250 + x.size * 12) : x.kind === "steps" ? 0 : 250);

/** 查別的也算換個方式：這些沒查成，後面有查到東西就好了。 */
const LOOKS = new Set(["find_text", "read_transcript", "get_state", "get_timeline", "check_audio", "listen"]);

/** 沒做成的這一步，後來有沒有補回來（同一件事做成了，或換個方式查到了）。 */
export const madeUp = (step: Step, all: readonly Part[]): boolean =>
  !step.ok && all.slice(all.indexOf(step) + 1).some((x) => x.kind === "step" && x.ok && !!x.tool && (x.tool === step.tool || (LOOKS.has(step.tool ?? "") && LOOKS.has(x.tool))));
