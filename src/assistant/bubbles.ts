// 最後更新：2026-12-31 01:36（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：AI 的一則回答在畫面上拆成幾個泡泡、查了什麼、改了什麼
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
  | Extract<Part, { kind: "pick" | "report" }> & { key: string };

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
  let says = 0;
  let group: Extract<Item, { kind: "steps" }> | null = null;
  /** 改了剪輯的小卡放在最後一次動手的地方。 */
  let cardAt = 0;
  parts.forEach((p, i) => {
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
    if (p.kind !== "text") return void out.push({ ...p, key: p.kind === "report" ? p.id : "pick" });
    const all = bubblesOf(p.text);
    for (const tokens of live && i === parts.length - 1 ? finished(p.text, all) : all) out.push({ kind: "say", key: `t${says++}`, tokens, size: tokens.reduce((n, x) => n + x.raw.length, 0) });
  });
  if (edits.length) out.splice(cardAt, 0, { kind: "changes", key: "changes", edits });
  return out;
}

/** 這一則出現之前「正在輸入」要多久：像有人在打字，但長的也不讓人多等。 */
export const typingMs = (x: Item): number => (x.kind === "say" ? Math.min(900, 250 + x.size * 12) : x.kind === "steps" ? 0 : 250);
