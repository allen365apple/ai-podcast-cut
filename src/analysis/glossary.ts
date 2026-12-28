// 最後更新：2026-12-29 04:31（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：表格裡錯字後面標「（✓）」的可以自動改，沒標的照舊只提醒
// 詞表：節目裡的人名、專有名詞怎麼寫才對，還有辨識器常把它聽成什麼。
//
// 一個詞有兩種用處：
// - 正確的寫法 → 辨識之前提示辨識器（就是原本的領域詞）。
// - 常聽錯的寫法 → 辨識之後照表改回來。
//
// 改字只換文字：每個字的編號、數量、起訖時間都不動，剪輯不受影響（跟 correct.ts 同一個原則）。
// 逐字稿的「字」常常一個中文字一個，所以錯字要跨好幾個字去找，不能一個字一個字比。

import { normText } from "./normalize";
import type { Transcript, Word } from "./types";

export interface Wrong {
  text: string;
  /** 要看上下文（這個寫法本身也可能是對的詞）：只標出來，不自動改。 */
  ask: boolean;
}

export interface Entry {
  right: string;
  wrongs: Wrong[];
}

/** 辨識器的提示只放得下前面這麼多字（跟 local_asr.py 的 TERMS_MAX 同一個數字），排後面的只用來改錯字。 */
export const PROMPT_BUDGET = 120;

const LIST_SEP = /[,，、;；]+/;
const EQ = /[=＝]/;
const ASK_TAIL = /[?？]+$/;
const idOf = (s: string) => s.trim().toLowerCase();
export const cps = (s: string) => Array.from(s);

/** 同一個詞併成一筆；同一個錯字只能對到一個正確寫法（先出現的算數）。 */
export function tidy(entries: readonly Entry[]): Entry[] {
  const out = new Map<string, Entry>();
  const taken = new Map<string, Wrong>();
  for (const e of entries) {
    // 正確寫法存在設定裡是用逗號分開的，裡面不能再有逗號
    const right = e.right.replace(new RegExp(LIST_SEP, "g"), "").trim();
    if (!right) continue;
    const cur = out.get(idOf(right)) ?? { right, wrongs: [] };
    out.set(idOf(right), cur);
    for (const w of e.wrongs) {
      const text = w.text.trim();
      if (!text || idOf(text) === idOf(right)) continue;
      const had = taken.get(idOf(text));
      // 兩邊說法不一樣時，取保守的：要看上下文
      if (had) had.ask ||= w.ask;
      else {
        const one = { text, ask: w.ask };
        taken.set(idOf(text), one);
        cur.wrongs.push(one);
      }
    }
  }
  return [...out.values()];
}

/**
 * 文字 → 詞表。一行一個詞：
 *   林小芳 = 林曉方、林小方、小方?
 * 等號後面是常聽錯的寫法；後面加 ? 的要看上下文，只標出來不自動改。
 * 沒有等號的一行可以用逗號、頓號放好幾個詞。# 開頭的是註解。
 */
export function parseGlossary(text: string | null | undefined): Entry[] {
  const out: Entry[] = [];
  for (const raw of (text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const at = line.search(EQ);
    if (at < 0) {
      for (const w of line.split(LIST_SEP)) if (w.trim()) out.push({ right: w.trim(), wrongs: [] });
      continue;
    }
    const wrongs = line
      .slice(at + 1)
      .split(LIST_SEP)
      .map((w) => w.trim())
      .filter(Boolean)
      .map((w) => ({ text: w.replace(ASK_TAIL, "").trim(), ask: ASK_TAIL.test(w) }));
    out.push({ right: line.slice(0, at).trim(), wrongs });
  }
  return tidy(out);
}

export function serializeGlossary(entries: readonly Entry[]): string {
  return entries.map((e) => (e.wrongs.length ? `${e.right} = ${e.wrongs.map((w) => w.text + (w.ask ? "?" : "")).join("、")}` : e.right)).join("\n");
}

/** 設定裡分兩欄存：正確寫法照舊是逗號分隔的領域詞（辨識器吃這個），錯字另外一欄。 */
export function toSettings(entries: readonly Entry[]): { hotwords: string; corrections: string } {
  const list = tidy(entries);
  return { hotwords: list.map((e) => e.right).join(","), corrections: serializeGlossary(list.filter((e) => e.wrongs.length)) };
}

export function fromSettings(hotwords: string | null | undefined, corrections: string | null | undefined): Entry[] {
  const rights = (hotwords ?? "").split(/[,，、;；\n\r]+/).map((w) => w.trim()).filter(Boolean);
  // 領域詞排前面（順序就是提示辨識器的順序）；只在錯字那一欄出現的接在後面，不能默默不見
  return tidy([...rights.map((right) => ({ right, wrongs: [] })), ...parseGlossary(corrections)]);
}

/** 前面幾個詞放得進辨識器的提示。 */
export function promptCount(entries: readonly Entry[]): number {
  let n = 0;
  let used = 0;
  for (const e of entries) {
    used += cps(e.right).length + 1;
    if (used > PROMPT_BUDGET) break;
    n++;
  }
  return n;
}

// ---- 匯入 ----

export interface Imported {
  entries: Entry[];
  /** 有幾列的錯字沒帶進來（一列有好幾個正確寫法、或正確寫法太長，程式不敢猜誰對誰）。 */
  skipped: number;
}

const RIGHT_MAX = 12;
const NOTE = /（[^）]*）|\([^)]*\)/g;
const plain = (cell: string) => cell.replace(/<[^>]+>/g, " ").replace(/\*\*|`/g, "").trim();
const HEAD = /^(正確|正字|正確寫法|right|correct)/i;

/** 錯字後面括號裡有這些字：整理的人確認過，可以自動改。 */
const AUTO_MARK = /[✓✔]|直接改|自動改/;

/** 照頓號、逗號切開，括號裡的不切（括號裡是對那一個錯字的註記）。 */
function splitTop(cell: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of cell) {
    if (c === "（" || c === "(") depth++;
    else if (c === "）" || c === ")") depth = Math.max(0, depth - 1);
    if (!depth && /[,，、;；]/.test(c)) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** 表格的一列 → 詞。保守：看不準的那一列只收正確寫法，不收錯字。 */
function fromRow(cells: string[]): { entries: Entry[]; skipped: boolean } {
  const first = plain(cells[0] ?? "").replace(NOTE, "").replace(/[《》「」]/g, "").trim();
  const long = first.includes("：") || first.includes(":");
  const rights = first
    .split(long ? /[：:]/ : /[、／/]/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!rights.length) return { entries: [], skipped: false };
  // 別人整理的表是給人看的，不是給程式照著改的：錯字本身可能是常用詞，也可能剛好卡在別的詞中間
  // （中文沒有空格，「小方」會吃到「大小方向」）。所以表格來的錯字一律先當成要看上下文，
  // 使用者在檢查視窗看過再一次改掉；確定沒問題的，自己在詞表裡把 ? 拿掉。
  // 例外：整理的人在某個錯字後面用括號標了「（✓）」或「（直接改）」，就是他確認過這個可以照著改。
  const wrongs = splitTop(plain(cells[1] ?? ""))
    .map((item) => {
      const notes = (item.match(NOTE) ?? []).join("");
      const text = item.replace(NOTE, "").trim();
      return { text: text.replace(ASK_TAIL, "").trim(), ask: ASK_TAIL.test(text) || !AUTO_MARK.test(notes) };
    })
    .filter((w) => w.text && !/^[—–-]+$/.test(w.text) && cps(w.text).length <= RIGHT_MAX);
  if (long) return { entries: [{ right: rights[0], wrongs: [] }], skipped: wrongs.length > 0 };
  if (rights.length > 1 || cps(rights[0]).length > RIGHT_MAX) return { entries: rights.map((right) => ({ right, wrongs: [] })), skipped: wrongs.length > 0 };
  return { entries: [{ right: rights[0], wrongs }], skipped: false };
}

/**
 * 讀別人整理好的詞表。認三種：
 * - Markdown 表格：第一欄正確寫法、第二欄常見錯字（頓號分開）。
 * - .csv / .tsv：第一欄正確寫法，後面每一欄都是錯字。
 *   這兩種的錯字先當成要看上下文（不自動改）；後面標了「（✓）」的才自動改，見 fromRow。
 * - 其他：就是 parseGlossary 的那種一行一個詞。
 */
export function importGlossary(text: string, fileName = ""): Imported {
  const lines = text.split(/\r?\n/);
  let rows: string[][] | null = null;
  if (/\.(csv|tsv)$/i.test(fileName)) {
    const sep = text.includes("\t") ? "\t" : ",";
    rows = lines.filter((l) => l.trim()).map((l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, "")));
    rows = rows.map((r) => [r[0], r.slice(1).filter(Boolean).join("、")]);
  } else if (lines.filter((l) => /^\s*\|.*\|\s*$/.test(l)).length >= 2) {
    rows = [];
    for (const l of lines) {
      if (!/^\s*\|/.test(l)) continue;
      const cells = l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      // 分隔線的上一列是表頭
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.pop();
      else rows.push(cells);
    }
  }
  if (!rows) return { entries: parseGlossary(text), skipped: 0 };
  let skipped = 0;
  const entries: Entry[] = [];
  for (const cells of rows) {
    if (HEAD.test(plain(cells[0] ?? ""))) continue;
    const r = fromRow(cells);
    entries.push(...r.entries);
    if (r.skipped) skipped++;
  }
  return { entries: tidy(entries), skipped };
}

/**
 * 新的併進舊的：舊的順序不動，新的詞接在後面。
 * 已經在舊詞表裡的錯字，對到誰、要不要看上下文都照舊的（使用者自己調過的不會被匯入的檔蓋掉）；只有新的錯字照新的。
 */
export function mergeGlossary(base: readonly Entry[], add: readonly Entry[]): Entry[] {
  const had = new Set(base.flatMap((e) => e.wrongs.map((w) => idOf(w.text))));
  return tidy([...base, ...add.map((e) => ({ ...e, wrongs: e.wrongs.filter((w) => !had.has(idOf(w.text))) }))]);
}

/**
 * 共用詞表換了新的一版：照新的跟。
 * 上一版帶進來、使用者沒動過的，新版拿掉就拿掉、改了標記就跟著改、搬到別的詞就跟著搬；
 * 使用者自己加的詞、自己調過的標記都不動，他刪掉的也不會又跑回來。新版多的照 `mergeGlossary` 加進來。
 */
export function followGlossary(cur: readonly Entry[], old: readonly Entry[], next: readonly Entry[]): Entry[] {
  const where = (list: readonly Entry[]) => {
    const m = new Map<string, { right: string; ask: boolean }>();
    for (const e of list) for (const w of e.wrongs) m.set(idOf(w.text), { right: idOf(e.right), ask: w.ask });
    return m;
  };
  const was = where(old);
  const now = where(next);
  const stays = new Set(next.map((e) => idOf(e.right)));
  const gone = new Set(old.map((e) => idOf(e.right)).filter((r) => !stays.has(r)));
  const kept: Entry[] = [];
  for (const e of cur) {
    const r = idOf(e.right);
    const wrongs: Wrong[] = [];
    for (const w of e.wrongs) {
      const o = was.get(idOf(w.text));
      // 上一版沒有、或跟上一版不一樣的，是使用者自己的
      if (!o || o.right !== r || o.ask !== w.ask) {
        wrongs.push(w);
        continue;
      }
      const n = now.get(idOf(w.text));
      if (n && n.right === r) wrongs.push(n.ask === w.ask ? w : { ...w, ask: n.ask });
    }
    if (gone.has(r) && !wrongs.length) continue;
    kept.push({ ...e, wrongs });
  }
  // 上一版就有、這一版沒變、使用者手上卻沒有的：是他自己刪掉的，不要又加回來
  const mine = new Set(cur.map((e) => idOf(e.right)));
  const have = new Set(cur.flatMap((e) => e.wrongs.map((w) => idOf(w.text))));
  const had = new Set(old.map((e) => idOf(e.right)));
  const fresh = next
    .filter((e) => mine.has(idOf(e.right)) || !had.has(idOf(e.right)))
    .map((e) => ({
      ...e,
      wrongs: e.wrongs.filter((w) => {
        const o = was.get(idOf(w.text));
        const same = o && o.right === idOf(e.right) && o.ask === w.ask;
        return !same || have.has(idOf(w.text));
      }),
    }));
  return mergeGlossary(kept, fresh);
}

// ---- 照詞表找逐字稿裡的錯字 ----

export interface Fix {
  key: string;
  sentence: number;
  /** 蓋到第幾個字到第幾個字（words 的位置，含頭尾）。 */
  from: number;
  to: number;
  wrong: string;
  right: string;
  ask: boolean;
  startMs: number;
  /** 這一句的文字，[a, b) 是錯字的位置。 */
  text: string;
  a: number;
  b: number;
  /** 改完之後那幾個字各自的文字；null = 字數塞不進去，只能手動改。 */
  next: string[] | null;
}

const SPACE = /\s/;
const fold = (s: string) => cps(s.normalize("NFKC").toLowerCase()).filter((c) => !SPACE.test(c));

/** 把新的文字分給原本那幾個字：字數一樣就照原本的切，不一樣就照比例；每個字至少要有一個字。 */
function spread(text: string, sizes: number[]): string[] | null {
  const all = cps(text);
  const solid = all.flatMap((c, i) => (SPACE.test(c) ? [] : [i]));
  const k = sizes.length;
  if (solid.length < k) return null;
  const total = sizes.reduce((a, b) => a + b, 0);
  const same = total === solid.length;
  const out: string[] = [];
  let used = 0;
  let cum = 0;
  let at = 0;
  for (let i = 0; i < k; i++) {
    cum += sizes[i];
    const want = same ? cum : Math.round((cum / total) * solid.length);
    const end = i === k - 1 ? solid.length : Math.min(Math.max(want, used + 1), solid.length - (k - 1 - i));
    // 空白跟著後面那個字走（辨識器的英文字本來就是「 OK」這樣帶著前面的空白）
    const stop = end === solid.length ? all.length : spaceBefore(all, solid[end]);
    out.push(all.slice(at, stop).join(""));
    at = stop;
    used = end;
  }
  return out;
}

function spaceBefore(all: string[], i: number): number {
  while (i > 0 && SPACE.test(all[i - 1])) i--;
  return i;
}

/**
 * 逐字稿裡照詞表會改到的地方。長的錯字先比（「王小芳方」先於「小方」），比到的字不再給別的錯字用；
 * 那個位置本來就已經是正確寫法的不算（正確寫法裡剛好包含錯字的時候）。不跨句子。
 */
export function findFixes(t: Transcript, entries: readonly Entry[]): Fix[] {
  const pats = tidy(entries)
    .flatMap((e) => e.wrongs.map((w) => ({ wrong: w.text, right: e.right, ask: w.ask, w: fold(w.text).join(""), r: fold(e.right).join("") })))
    .filter((p) => p.w && p.w !== p.r)
    .sort((a, b) => b.w.length - a.w.length);
  if (!pats.length) return [];
  const pos = new Map(t.words.map((w, i) => [w.id, i]));
  const out: Fix[] = [];
  t.sentences.forEach((s, sentence) => {
    const idx = s.wordIds.flatMap((id) => (pos.has(id) ? [pos.get(id)!] : []));
    // 每個拿來比對的字：是第幾個 word 的第幾個字元
    const own: { w: number; c: number }[] = [];
    let hay = "";
    const raw = idx.map((i) => cps(t.words[i].text));
    raw.forEach((chars, w) =>
      chars.forEach((ch, c) => {
        if (SPACE.test(ch)) return;
        const f = fold(ch).join("");
        // 一個字元正規化後可能變成好幾個（全形、合字），每一個都指回同一個字元
        for (const x of cps(f)) {
          hay += x;
          own.push({ w, c });
        }
      }),
    );
    if (!hay) return;
    const hayCps = cps(hay);
    const text = hayCps.join("");
    const taken = new Array<boolean>(hayCps.length).fill(false);
    for (const p of pats) {
      const n = cps(p.w).length;
      const offs: number[] = [];
      for (let o = p.r.indexOf(p.w); o >= 0; o = p.r.indexOf(p.w, o + 1)) offs.push(cps(p.r.slice(0, o)).length);
      const rn = cps(p.r).length;
      for (let u = text.indexOf(p.w); u >= 0; u = text.indexOf(p.w, u + 1)) {
        const at = cps(text.slice(0, u)).length;
        if (taken.slice(at, at + n).some(Boolean)) continue;
        if (offs.some((o) => at - o >= 0 && hayCps.slice(at - o, at - o + rn).join("") === p.r)) continue;
        for (let i = at; i < at + n; i++) taken[i] = true;
        const first = own[at];
        const last = own[at + n - 1];
        const head = raw[first.w].slice(0, first.c).join("");
        const tail = raw[last.w].slice(last.c + 1).join("");
        const sizes = raw.slice(first.w, last.w + 1).map((chars) => chars.filter((c) => !SPACE.test(c)).length);
        const before = raw.slice(0, first.w).reduce((sum, chars) => sum + chars.join("").length, 0) + head.length;
        const span = raw.slice(first.w, last.w + 1).map((c) => c.join("")).join("");
        out.push({
          key: `${idx[first.w]}:${first.c}:${p.wrong}`,
          sentence,
          from: idx[first.w],
          to: idx[last.w],
          wrong: p.wrong,
          right: p.right,
          ask: p.ask,
          startMs: t.words[idx[first.w]].startMs,
          text: raw.map((c) => c.join("")).join(""),
          a: before,
          b: before + span.length - head.length - tail.length,
          next: spread(head + p.right + tail, sizes),
        });
      }
    }
  });
  return out.sort((x, y) => x.from - y.from);
}

/** 把這幾處改掉。一次做完：21,000 個字的逐字稿也只重組改到的那幾段。 */
export function applyFixes(t: Transcript, fixes: readonly Fix[]): { transcript: Transcript; count: number } {
  const todo = fixes.filter((f) => f.next);
  if (!todo.length) return { transcript: t, count: 0 };
  const words: Word[] = t.words.slice();
  const segs = new Set<number>();
  for (const f of todo) {
    f.next!.forEach((text, i) => {
      const w = words[f.from + i];
      words[f.from + i] = { ...w, text, norm: normText(text) };
      segs.add(w.segId);
    });
  }
  const byId = new Map(words.map((w) => [w.id, w]));
  // 整段的文字也要跟著：節目筆記與匯出讀的是它
  const segments = t.segments.map((seg) => (segs.has(seg.id) ? { ...seg, text: seg.wordIds.map((id) => byId.get(id)?.text ?? "").join("") } : seg));
  return { transcript: { ...t, words, segments }, count: todo.length };
}

export interface Tally {
  wrong: string;
  right: string;
  ask: boolean;
  count: number;
}

/** 哪個錯字改成什麼、各幾處（多的排前面）。 */
export function tally(fixes: readonly Fix[]): Tally[] {
  const by = new Map<string, Tally>();
  for (const f of fixes) {
    const k = `${f.wrong}\u0000${f.right}`;
    const cur = by.get(k);
    if (cur) cur.count++;
    else by.set(k, { wrong: f.wrong, right: f.right, ask: f.ask, count: 1 });
  }
  return [...by.values()].sort((a, b) => b.count - a.count);
}
