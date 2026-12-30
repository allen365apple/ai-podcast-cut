// 最後更新：2026-12-31 03:12（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：量出成品裡停了多久，算出要剪哪裡才會縮到指定的長度；拖太長的字收回聽得到的地方
// 句子之間的停頓。看的是剪完之後的時間軸：剪掉一句話，前後兩個停頓會接成一個長的，看原始錄音看不出來。
import { endOf, type Clip } from "../tracks/model";
import { cutWordIds, type CutRange } from "./cuts";
import { rmsU8ToDb, type LocalAnalysis } from "./peaks";
import type { Transcript } from "./types";

export interface Pause extends CutRange {
  /** 是哪幾段來源接起來的；atMs 是那一段在成品的哪裡開始。 */
  parts: { mediaId: string; startMs: number; endMs: number; atMs: number }[];
  /** 在最前面、最後面：旁邊只有一頭有人講話。 */
  edge: "head" | "tail" | null;
}

/** 沒有特別指定時，停多久算太長、縮到多長。 */
export const PAUSE_OVER_MS = 1500;
export const PAUSE_TO_MS = 700;
/** 再短就是正常講話的停頓了，不收。 */
export const PAUSE_LIMITS = { over: 500, to: 200 } as const;

/** 停頓中間夾著這麼短的一點聲音（嘴巴的「嗒」一聲）還算同一個停頓。 */
const BLIP_MS = 50;
/** 比平常講話小這麼多才算沒有聲音：吸氣、嘆氣、小聲的「嗯」都比這大聲，不會被當成空白。 */
const BELOW_DB = 28;
/** 停在哪裡接回去：後面那句前面的吸氣多半跟著那句走，所以後面留得比前面多。 */
const BEFORE_SHARE = 0.4;

/**
 * 多小聲算沒有聲音（dB）。每支錄音不一樣：比講話小很多，但要比底噪大一點點，不然吵一點的房間永遠找不到停頓。
 */
export function quietLine(a: LocalAnalysis): number {
  const count = new Array<number>(256).fill(0);
  for (let i = 0; i < a.nBuckets; i++) count[a.rmsU8[i]]++;
  const at = (share: number) => {
    let left = share * a.nBuckets;
    for (let v = 0; v < 256; v++) if ((left -= count[v]) < 0) return rmsU8ToDb(v);
    return 0;
  };
  const [floor, loud] = [at(0.05), at(0.9)];
  return Math.min(Math.max(loud - BELOW_DB, floor + 4), loud - 18);
}

/** 主軌上安靜了 overMs 以上的地方，依時間排。levels 沒有的錄音（還沒分析完）當成有聲音。 */
export function findPauses(clips: readonly Clip[], levels: (mediaId: string) => LocalAnalysis | undefined, overMs: number): Pause[] {
  const out: Pause[] = [];
  const lines = new Map<string, number>();
  let run: Pause | null = null;
  const close = () => {
    if (run && run.endMs - run.startMs >= overMs) out.push(run);
    run = null;
  };
  let prevEnd = -1;
  for (const c of clips) {
    if (c.startMs !== prevEnd) close();
    prevEnd = endOf(c);
    const a = c.muted ? undefined : levels(c.mediaId);
    if (!a) {
      close();
      continue;
    }
    let line = lines.get(c.mediaId);
    if (line === undefined) lines.set(c.mediaId, (line = quietLine(a)));
    const ms = 1000 / a.pps;
    const [lo, hi] = [Math.floor(c.inMs / ms), Math.min(a.nBuckets, Math.ceil(c.outMs / ms))];
    const outAt = (i: number) => Math.round(c.startMs + Math.min(Math.max(i * ms, c.inMs), c.outMs) - c.inMs);
    /** 安靜的地方到哪一格為止。 */
    const add = (from: number, to: number) => {
      const [s, e] = [outAt(from), outAt(to)];
      if (e <= s) return;
      if (run && s - run.endMs <= BLIP_MS) run.endMs = e;
      else {
        close();
        run = { startMs: s, endMs: e, parts: [], edge: null };
      }
      const src = { mediaId: c.mediaId, startMs: Math.round(s - c.startMs + c.inMs), endMs: Math.round(e - c.startMs + c.inMs), atMs: s };
      const last = run.parts[run.parts.length - 1];
      if (last && last.mediaId === src.mediaId && src.startMs >= last.endMs && src.startMs - last.endMs <= BLIP_MS) last.endMs = src.endMs;
      else run.parts.push(src);
    };
    let start = -1;
    for (let i = lo; i <= hi; i++) {
      const quiet = i < hi && rmsU8ToDb(a.rmsU8[i]) < line;
      if (quiet && start < 0) start = i;
      if (!quiet && start >= 0) {
        add(start, i);
        start = -1;
      }
    }
  }
  close();
  const end = clips.length ? endOf(clips[clips.length - 1]) : 0;
  return out.map((p) => ({ ...p, edge: p.startMs <= (clips[0]?.startMs ?? 0) + BLIP_MS ? "head" : p.endMs >= end - BLIP_MS ? "tail" : null }));
}

/** 這個停頓要縮到 toMs，剪掉中間的哪一段（成品時間）。頭尾各留一點，字的尾音和吸氣都還在。 */
export function pauseCut(p: Pause, toMs: number): CutRange | null {
  const spare = p.endMs - p.startMs - toMs;
  if (spare < 20) return null;
  const before = p.edge === "head" ? 0 : p.edge === "tail" ? toMs : Math.round(toMs * BEFORE_SHARE);
  return { startMs: p.startMs + before, endMs: p.startMs + before + Math.round(spare) };
}

/** 成品的一段落在這個停頓的哪幾段來源。 */
export function pauseSrc(p: Pause, cut: CutRange): Pause["parts"] {
  return p.parts.flatMap((x) => {
    const [a, b] = [Math.max(0, cut.startMs - x.atMs), Math.min(x.endMs - x.startMs, cut.endMs - x.atMs)];
    return b > a ? [{ ...x, startMs: x.startMs + a, endMs: x.startMs + b, atMs: x.atMs + a }] : [];
  });
}

/** 有沒有一整句都在這個安靜的地方：可能是量不到的小聲講話，不要碰。 */
export const saidInside = (p: Pause, mediaId: string, t: Transcript | undefined): boolean =>
  !!t && p.parts.some((x) => x.mediaId === mediaId && t.sentences.some((s) => s.startMs >= x.startMs && s.endMs <= x.endMs));

/** 一個字至少這麼長。 */
const MIN_WORD_MS = 20;

/**
 * 辨識出來的字常常拉得太長，尾巴一路拖到停頓裡（「而且」拖了三秒）。停頓剪掉之後，這種字有一半以上不見了，
 * 會被當成剪掉的字：逐字稿劃掉、字幕少字，但聲音明明還在。把它們的時間收回聽得到的地方。
 * gone：剪掉的停頓在來源的哪裡，quiet 是那整塊安靜的地方。沒有要收的就回原本那一份。
 */
export function tightenWords(t: Transcript, gone: readonly { cut: CutRange; quiet: CutRange }[]): Transcript {
  const words = [...t.words];
  const moved = new Set<number>();
  for (const { cut, quiet } of gone) {
    const ids = cutWordIds(words, cut);
    if (!ids.length) continue;
    // 字有先後：前面的歸停頓之前，後面的歸停頓之後
    const early = ids.filter((i) => quiet.startMs - words[i].startMs >= words[i].endMs - quiet.endMs).length;
    const put = (list: number[], lo: number, hi: number) => {
      if (!list.length || hi - lo < MIN_WORD_MS * list.length) return;
      const fit = list.map((i) => ({ i, startMs: Math.max(lo, Math.min(hi, words[i].startMs)), endMs: Math.max(lo, Math.min(hi, words[i].endMs)) }));
      const ok = fit.every((x, n) => x.endMs - x.startMs >= MIN_WORD_MS && (!n || x.startMs >= fit[n - 1].endMs));
      fit.forEach((x, n) => {
        const [startMs, endMs] = ok ? [x.startMs, x.endMs] : [lo + ((hi - lo) * n) / list.length, lo + ((hi - lo) * (n + 1)) / list.length];
        words[x.i] = { ...words[x.i], startMs: Math.round(startMs), endMs: Math.round(endMs) };
        moved.add(words[x.i].id);
      });
    };
    const [a, b] = [ids.slice(0, early), ids.slice(early)];
    // 隔壁的字也伸進停頓、把位子佔滿了：一起往回收
    while (a.length && a[0] > 0 && words[a[0] - 1].endMs > cut.startMs - MIN_WORD_MS * a.length && words[a[0] - 1].startMs < cut.startMs) a.unshift(a[0] - 1);
    while (b.length && b[b.length - 1] + 1 < words.length && words[b[b.length - 1] + 1].startMs < cut.endMs + MIN_WORD_MS * b.length) b.push(b[b.length - 1] + 1);
    put(a, Math.max(words[a[0] - 1]?.endMs ?? 0, Math.min(words[a[0]]?.startMs ?? 0, quiet.startMs)), cut.startMs);
    put(b, cut.endMs, Math.min(words[b[b.length - 1] + 1]?.startMs ?? Infinity, Math.max(words[b[b.length - 1]]?.endMs ?? 0, quiet.endMs)));
  }
  if (!moved.size) return t;
  const of = new Map(words.map((w) => [w.id, w]));
  return {
    ...t,
    words,
    sentences: t.sentences.map((s) => {
      const [first, last] = [s.wordIds[0], s.wordIds[s.wordIds.length - 1]];
      const [startMs, endMs] = [moved.has(first) ? of.get(first)!.startMs : s.startMs, moved.has(last) ? of.get(last)!.endMs : s.endMs];
      return startMs === s.startMs && endMs === s.endMs ? s : { ...s, startMs, endMs };
    }),
  };
}
