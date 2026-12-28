// 最後更新：2026-12-28 20:47（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：測試：別人的時間軸對到這份錄音上
import { describe, expect, it } from "vitest";
import { drt, xmeml } from "./fixtures";
import { ForeignError, readForeign, type Foreign, type ForeignClip } from "./foreign";
import { E_LENGTH, E_MISSING, E_NONE, place, sourcesToMeasure, type Target } from "./place";

const F = 1000 / 24;
/** 三個錄音檔實際多長（毫秒）：都不是整數格，跟真的錄音機一樣。 */
const REAL = { a: 100_037.5, b: 100_037.5, c: 50_020.25 };
/** 現在開的錄音：這幾個檔接起來的。 */
const made = (...keys: (keyof typeof REAL)[]): Target => ({ mediaId: "m", name: "第一集 合併.wav", durationMs: keys.reduce((n, k) => n + REAL[k], 0) });
const TARGET = made("a", "b", "c");
const A = made("a");
const AB = made("a", "b");
const clip = (source: string, inF: number, outF: number, startF: number, more: Partial<ForeignClip> = {}): ForeignClip => ({ source, inMs: inF * F, outMs: outF * F, startMs: startF * F, ...more });
const foreign = (tracks: ForeignClip[][], fades = 0): Foreign => ({
  from: "xmeml",
  name: "t",
  frameMs: F,
  tracks: tracks.map((clips, i) => ({ clips, fades: i ? 0 : fades })),
  // 檔案自己說的長度只準到一格（往下取）
  sources: [
    { id: "c", name: "REC003.WAV", durMs: 1200 * F },
    { id: "a", name: "REC001.WAV", durMs: 2400 * F },
    { id: "b", name: "REC002.WAV", durMs: 2400 * F },
    { id: "x", name: "配樂.mp3", durMs: 500 * F },
  ],
});
const ids = () => {
  let n = 0;
  return () => `c${n++}`;
};
const spans = (f: Foreign, target = TARGET, lens: Record<string, number> = REAL) => place(f, target, lens, ids()).clips.map((c) => [c.inMs, c.outMs, c.startMs]);
const fail = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof ForeignError ? [e.message, e.args] : ["別的錯", String(e)];
  }
  return ["沒有丟錯"];
};

describe("對到現在開的這份錄音", () => {
  it("幾個檔照檔名接起來：各檔從哪開始用實際量到的長度算", () => {
    const f = foreign([[clip("a", 240, 480, 0), clip("b", 24, 48, 240), clip("c", 0, 240, 264)]]);
    expect(sourcesToMeasure(f, TARGET).map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(spans(f)).toEqual([
      [10_000, 20_000, 0],
      [101_038, 102_038, 10_000],
      [200_075, 210_075, 11_000],
    ]);
  });

  it("檔尾和下一個檔的檔頭連著用：對齊到實際的邊，合成一段（不留幾毫秒的假剪接）", () => {
    // 對方看到的檔長是 2400 格（100 秒），實際多 37.5 毫秒
    const f = foreign([[clip("a", 2000, 2400, 0), clip("b", 0, 2400, 400), clip("c", 0, 1200, 2800)]]);
    const p = place(f, TARGET, REAL, ids());
    expect(p.clips).toEqual([{ id: "c0", mediaId: "m", inMs: 83_333, outMs: 250_095, startMs: 0 }]);
    expect(p.keptMs).toBe(250_095 - 83_333);
  });

  it("只切開沒剪掉的兩段合成一段；音量不一樣的不合", () => {
    expect(spans(foreign([[clip("a", 0, 240, 0), clip("a", 240, 480, 240), clip("a", 600, 720, 480)]]), A)).toEqual([
      [0, 20_000, 0],
      [25_000, 30_000, 20_000],
    ]);
    const p = place(foreign([[clip("a", 0, 240, 0), clip("a", 240, 480, 240, { gainDb: -3 }), clip("a", 480, 720, 480, { gainDb: -3, off: true })]]), A, REAL, ids());
    expect(p.clips.map((c) => [c.inMs, c.outMs, c.gainDb, c.muted])).toEqual([
      [0, 10_000, undefined, undefined],
      [10_000, 20_000, -3, undefined],
      [20_000, 30_000, -3, true],
    ]);
  });

  it("起點一路累加：前後永遠相連，時間都是整數", () => {
    const f = foreign([[clip("a", 1, 8, 0), clip("a", 11, 18, 7), clip("a", 21, 30, 14), clip("b", 5, 12, 23)]]);
    const p = place(f, AB, REAL, ids());
    let at = 0;
    for (const c of p.clips) {
      expect([c.startMs, Number.isInteger(c.inMs), Number.isInteger(c.outMs)]).toEqual([at, true, true]);
      at += c.outMs - c.inMs;
    }
    expect(p.keptMs).toBe(at);
  });

  it("中間的空白接起來並算個數；片段沒照順序也照時間軸排", () => {
    const p = place(foreign([[clip("a", 480, 720, 600), clip("a", 0, 240, 0)]], 2), A, REAL, ids());
    expect(p.clips.map((c) => [c.inMs, c.outMs, c.startMs])).toEqual([
      [0, 10_000, 0],
      [20_000, 30_000, 10_000],
    ]);
    expect([p.gaps, p.fades, p.skipped, p.others]).toEqual([1, 2, 0, 0]);
  });

  it("好幾條軌：剪法一樣的當同一份（音量不同不算），不一樣的算個數", () => {
    const a = [clip("a", 0, 240, 0), clip("b", 0, 240, 240)];
    const same = a.map((c) => ({ ...c, gainDb: -4.7 }));
    expect(place(foreign([a, same, same]), AB, REAL).others).toBe(0);
    expect(place(foreign([a, same, [clip("a", 0, 100, 0)], []]), AB, REAL).others).toBe(1);
    // 第一條是空的：用第一條有東西的
    expect(spans(foreign([[], a]), AB)).toEqual([
      [0, 10_000, 0],
      [100_038, 110_038, 10_000],
    ]);
  });

  it("用不上的片段跳過並算個數：變速、太短", () => {
    const p = place(foreign([[clip("a", 0, 240, 0), clip("a", 300, 400, 240, { warp: true }), clip("a", 500, 500.5, 340), clip("a", 600, 720, 341)]]), A, REAL, ids());
    expect(p.clips.map((c) => [c.inMs, c.outMs])).toEqual([
      [0, 10_000],
      [25_000, 30_000],
    ]);
    expect(p.skipped).toBe(2);
  });

  it("現在開的就是其中一個檔（檔名一樣）：只匯入那個檔的片段，不用量長度", () => {
    const f = foreign([[clip("a", 0, 240, 0), clip("b", 24, 48, 240), clip("x", 0, 100, 264)]]);
    const target = { mediaId: "m", name: "rec002.wav", durationMs: REAL.b };
    expect(sourcesToMeasure(f, target)).toEqual([]);
    const p = place(f, target, {}, ids());
    expect(p.clips.map((c) => [c.inMs, c.outMs, c.startMs])).toEqual([[1000, 2000, 0]]);
    expect(p.skipped).toBe(2);
  });

  it("對不起來就不匯入：量不到、長度不一樣、沒有可用的片段", () => {
    const f = foreign([[clip("a", 0, 240, 0), clip("b", 0, 240, 240)]]);
    expect(fail(() => place(f, TARGET, { a: REAL.a }))).toEqual([E_MISSING, { name: "REC002.WAV" }]);
    // 只用到兩個檔，加起來比這份短
    expect(fail(() => place(f, TARGET, REAL))).toEqual([E_LENGTH, { a: "3:20.075", b: "4:10.095" }]);
    const two = AB;
    expect(place(f, two, REAL).clips).toHaveLength(2);
    expect(fail(() => place(f, { ...two, durationMs: two.durationMs + 101 }, REAL))).toEqual([E_LENGTH, { a: "3:20.075", b: "3:20.176" }]);
    expect(place(f, { ...two, durationMs: two.durationMs + 100 }, REAL).clips).toHaveLength(2);
    expect(fail(() => place(foreign([[clip("a", 0, 240, 0, { warp: true })]]), TARGET, REAL))).toEqual([E_NONE, {}]);
    expect(fail(() => place(foreign([[]]), TARGET, REAL))).toEqual([E_NONE, {}]);
  });

  it("只有一個檔、量不到、但它說的長度跟這份一樣：當成同一份錄音換了檔名", () => {
    const f = foreign([[clip("a", 240, 480, 0)]]);
    const target = { mediaId: "m", name: "改過名字.wav", durationMs: REAL.a };
    expect(spans(f, target, {})).toEqual([[10_000, 20_000, 0]]);
    expect(fail(() => place(f, { ...target, durationMs: REAL.a + 500 }, {}))).toEqual([E_MISSING, { name: "REC001.WAV" }]);
  });

  it("超出這份錄音的夾回來；音量夾在正負 30", () => {
    const f = foreign([[clip("a", 2300, 2500, 0, { gainDb: 60 })]]);
    const p = place(f, { mediaId: "m", name: "REC001.WAV", durationMs: 100_000 }, {}, ids());
    expect(p.clips).toEqual([{ id: "c0", mediaId: "m", inMs: 95_833, outMs: 100_000, startMs: 0, gainDb: 30 }]);
  });
});

describe("從檔案一路到片段", () => {
  const files = { "REC001.WAV": 2400, "REC002.WAV": 2400, "REC003.WAV": 1200 };
  const lens = (f: Foreign) => Object.fromEntries(sourcesToMeasure(f, TARGET).map((s, i) => [s.id, [REAL.a, REAL.b, REAL.c][i]]));

  it("XML 和 DRT 同一條時間軸，匯入的結果一樣", () => {
    const x = readForeign([
      {
        name: "t.xml",
        text: xmeml({
          files,
          tracks: [[{ file: "REC001.WAV", start: 0, end: -1, in: 240, out: 480 }, { fade: [238, 242] }, { file: "REC001.WAV", start: -1, end: 2040, in: 598, out: 2398 }, { file: "REC002.WAV", start: 2040, end: 4440, in: 0, out: 2400 }, { file: "REC003.WAV", start: 4440, end: 5640, in: 0, out: 1200 }]],
        }),
      },
    ]);
    const d = readForeign(drt({ tracks: [[{ file: "REC001.WAV", start: 0, dur: 240, in: 240 }, { file: "REC001.WAV", start: 240, dur: 1800, in: 600 }, { file: "REC002.WAV", start: 2040, dur: 2400 }, { file: "REC003.WAV", start: 4440, dur: 1200 }]], fades: [1] }));
    const [a, b] = [place(x, TARGET, lens(x), ids()), place(d, TARGET, lens(d), ids())];
    expect(a).toEqual(b);
    expect(a.clips.map((c) => [c.inMs, c.outMs, c.startMs])).toEqual([
      [10_000, 20_000, 0],
      [25_000, 250_095, 10_000],
    ]);
    expect([a.fades, a.gaps, a.skipped, a.others]).toEqual([1, 0, 0, 0]);
  });
});
