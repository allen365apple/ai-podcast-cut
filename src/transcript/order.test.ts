// 最後更新：2026-12-31 05:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增測試：搬動過之後，逐字稿、選字、AI 讀到的、字幕的先後都跟成品一樣（含隨機搬、剪）
import { describe, expect, it } from "vitest";
import { buildCues } from "../analysis/captions";
import type { Sentence, Transcript, Word } from "../analysis/types";
import { linesOf } from "../assistant/tools";
import { quoteOf } from "../assistant/quote";
import { derive, srcRanges, type Derived } from "../tracks/derive";
import { endOf, type Clip, type Timeline } from "../tracks/model";
import { cutOnTrack, moveOnMain, splitAt } from "../tracks/ops";
import { blocksOf, pickBetween, shownOf } from "./copies";
import { around, cutRuns, picked, type Marked, type Para } from "./paragraphs";
import { bodyParas, orderOf, startOf, wordBefore, wordNow } from "./order";

const S = 1000;
/** 60 個字，一秒一個（唸 0.8 秒），五個字一句。 */
const words = Array.from({ length: 60 }, (_, i): Word => ({ id: i, segId: 0, text: String.fromCharCode(0x4e00 + i), norm: "", startMs: i * S, endMs: i * S + 800, prob: 1 }));
const sentences = Array.from({ length: 12 }, (_, i): Sentence => ({ id: i, wordIds: [0, 1, 2, 3, 4].map((x) => i * 5 + x), startMs: i * 5 * S, endMs: i * 5 * S + 4800, endsWithQuestion: false }));
const t = { words, sentences, segments: [], vad: [], durationMs: 60 * S, language: "zh", model: "" } as Transcript;
const tl = (...list: [number, number, string?][]): Timeline => {
  let at = 0;
  const clips = list.map(([a, b, name], i): Clip => {
    const c = { id: `c${i}`, mediaId: "m", inMs: a * S, outMs: b * S, startMs: at, ...(name ? { name } : {}) };
    at += (b - a) * S;
    return c;
  });
  return { autoJoin: true, tracks: [{ id: "main", kind: "main", clips }] };
};
const at = (x: Timeline) => derive(x, "m", 60 * S, words);
const idsIn = (list: readonly Para[]) => list.flatMap((p) => p.sentences.flatMap((s) => s.wordIds));
const said = (d: Derived) => blocksOf(t, shownOf(t, d), d).map((p) => p.sentences.map((s) => s.id % 1e6));
const upTo = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
/** 第 8 句搬到第 1 句後面。 */
const MOVED = tl([0, 10], [40, 45], [10, 40], [45, 60]);

describe("搬動過，逐字稿照成品的先後", () => {
  it("沒搬過、只有剪：照錄音的順序，跟以前一樣", () => {
    for (const x of [tl([0, 60]), tl([0, 10], [20, 60]), tl([40, 45, "精華"], [0, 60])]) expect(orderOf(words, at(x))).toBeNull();
  });
  it("搬一句：那一句自己一段，放在成品的位置", () => {
    const d = at(MOVED);
    expect(said(d).flat()).toEqual([0, 1, 8, 2, 3, 4, 5, 6, 7, 9, 10, 11]);
    // 往回跳的地方才斷開，沒有往回的照樣是同一段
    expect(said(d)).toEqual([[0, 1, 8], [2, 3, 4, 5, 6, 7, 9, 10, 11]]);
    expect(blocksOf(t, shownOf(t, d), d).map((p) => startOf(d, words, idsIn([p]), orderOf(words, d)))).toEqual([0, 15 * S]);
  });
  it("搬半句：同一句分成兩塊，編號不撞，還認得是哪一句", () => {
    const d = at(tl([42, 45], [0, 42], [45, 60]));
    const list = blocksOf(t, shownOf(t, d), d).flatMap((p) => p.sentences);
    expect(new Set(list.map((s) => s.id)).size).toBe(list.length);
    expect(list.filter((s) => s.id % 1e6 === 8).map((s) => s.wordIds)).toEqual([[42, 43, 44], [40, 41]]);
  });
  it("剪掉的字跟著它前面那個字；全部剪掉的一段，時間是接起來的那一點", () => {
    const d = at(tl([0, 10], [40, 45], [15, 40], [50, 60]));
    const o = orderOf(words, d)!;
    expect(o.ids.slice(0, 25)).toEqual([...upTo(0, 15), ...upTo(40, 50), 15, 16, 17, 18, 19].slice(0, 25));
    expect(startOf(d, words, [10, 11], o)).toBe(9800);
    // 剪掉的地方前後接的是成品上的鄰居
    const cut = new Set(d.cuts.flatMap((c) => c.wordIds));
    const [run] = cutRuns(words, cut);
    expect(around(words, cut, run, o).after).toBe(`${words.slice(40, 45).map((w) => w.text).join("")}…`);
  });
  it("播放線：停著是後面最近的字，播放中是正在唸的字", () => {
    const o = orderOf(words, at(MOVED))!;
    expect(wordNow(o, 9900, false)).toBe(40);
    expect(wordNow(o, 9900, true)).toBe(9);
    expect(wordNow(o, 10_100, true)).toBe(40);
    expect(wordNow(o, 14_900, false)).toBe(10);
    expect(wordBefore(o, 14_900)).toBe(44);
    expect(wordNow(o, 60_000, false)).toBe(-1);
  });
  it("選字：只選搬過去的那一句，用錄音時間；跨過接點，用成品時間，標到的就是框到的", () => {
    const d = at(MOVED);
    const s = shownOf(t, d);
    expect(pickBetween(s, d, 40, 44.5)).toEqual({ words: { startMs: 40 * S, endMs: 44_800 } });
    // 從第 8 個字的前面，拖到搬過來的第二個字後面
    expect(pickBetween(s, d, 8, 41.5)).toEqual({ out: { startMs: 8 * S, endMs: 11_800 } });
    expect(pickBetween(s, d, 9.5, 40)).toBeNull();
    const parts = srcRanges(d, { startMs: 8 * S, endMs: 11_800 }, true);
    const sel: Marked = { ...parts[0], parts };
    expect(words.filter((w) => picked(w, sel)).map((w) => w.id)).toEqual([8, 9, 40, 41]);
    expect(quoteOf(t, d, sel)).toMatchObject({ at: "0:08–0:11", text: [8, 9, 40, 41].map((i) => words[i].text).join("").replace(words[40].text, ` ${words[40].text}`) });
  });
  it("AI 讀到的也照成品：編號不變、跳開的地方有時間；分次讀不漏", () => {
    const d = at(MOVED);
    const nums = (x: string) => x.split("\n").flatMap((l) => (/^\d/.test(l) ? [parseInt(l) - 1] : []));
    const r = linesOf(t, d, 0, 11);
    expect(nums(r.text)).toEqual([0, 1, 8, 2, 3, 4, 5, 6, 7, 9, 10, 11]);
    expect(r.text).toContain("[0:10]\n9 ");
    expect(r.text).toContain("[0:15]\n3 ");
    expect(r.text).toContain("（有搬動過");
    const got: number[] = [];
    for (let from: number | null = 0; from !== null; ) {
      const page = linesOf(t, d, from, 11, 30);
      got.push(...nums(page.text));
      from = page.next;
    }
    expect(got.sort((a, b) => a - b)).toEqual(upTo(0, 12));
    expect(linesOf(t, at(tl([0, 60])), 0, 11).text).not.toContain("搬動過");
  });
});

/** 可重現的亂數。 */
const rng = (seed: number) => () => ((seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff);

describe("隨機搬、剪", () => {
  it("逐字稿、字幕、選字的先後都跟成品一樣", () => {
    for (let seed = 1; seed <= 120; seed++) {
      const r = rng(seed);
      const pick = (n: number) => Math.floor(r() * n);
      let x = tl([0, 60]);
      for (let step = 0; step < 5; step++) {
        const total = endOf(x.tracks[0].clips[x.tracks[0].clips.length - 1]);
        const a = pick(total / S - 6) * S;
        const b = a + (1 + pick(5)) * S;
        if (r() < 0.4) x = cutOnTrack(x, "main", a, b);
        else {
          const to = pick(total / S) * S;
          for (const ms of [a, b, to]) x = splitAt(x, ms, x.tracks[0].clips.map((c) => c.id));
          const ids = x.tracks[0].clips.filter((c) => c.startMs >= a && endOf(c) <= b).map((c) => c.id);
          x = moveOnMain(x, ids, to);
        }
      }
      const d = at(x);
      const o = orderOf(words, d);
      const shown = idsIn(bodyParas(t, o));
      expect([...shown].sort((p, q) => p - q), `${seed}`).toEqual(upTo(0, 60));
      const cut = new Set(d.cuts.flatMap((c) => c.wordIds));
      const kept = shown.filter((id) => !cut.has(id));
      const srt = buildCues({ words, sentences, keeps: d.keeps }).map((c) => c.text).join("").replace(/\s/g, "");
      expect(kept.map((id) => words[id].text).join(""), `${seed}`).toBe(srt);
      // 隨便框一段：標起來的（沒剪掉的）就是框到的
      const [p, q] = [pick(60), pick(60)].sort((m, n) => m - n);
      const got = pickBetween(shownOf(t, d), d, shown[p], shown[q] + 0.5);
      const want = shown.slice(p, q + 1).filter((id) => !cut.has(id));
      if (!got || !want.length) continue;
      const parts = "out" in got ? srcRanges(d, got.out, true) : [got.words];
      const lit = words.filter((w) => !cut.has(w.id) && picked(w, { ...parts[0], parts })).map((w) => w.id);
      expect(lit, `${seed}`).toEqual([...want].sort((m, n) => m - n));
    }
  });
});
