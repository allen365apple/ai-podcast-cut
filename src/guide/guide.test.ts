// 最後更新：2027-01-02 06:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：加上示範到一半離開練習場的測試
import { describe, expect, it, vi } from "vitest";
import { placeCard } from "./place";
import { readGuide } from "./progress";
import { clipOf, isSoundcheck, pickWindow } from "./material";
import { buildTranscript } from "./material";
import { show, stopShow, wait } from "./show";

const view = { width: 1440, height: 900 };
const card = { width: 276, height: 120 };

describe("說明卡的位置", () => {
  it("放得下就放在想要的那一邊，箭頭對著中間", () => {
    const s = placeCard({ left: 600, top: 300, width: 100, height: 40 }, card, view, "bottom");
    expect(s).toMatchObject({ side: "bottom", top: 354, left: 512, arrow: 138 });
  });
  it("右上角的按鈕：不超出畫面，箭頭還是指著它", () => {
    const s = placeCard({ left: 1400, top: 6, width: 30, height: 30 }, card, view, "bottom");
    expect(s.left + card.width).toBeLessThanOrEqual(view.width - 8);
    expect(s.left + s.arrow).toBeGreaterThan(1400);
  });
  it("想放左邊但左邊沒有位置，就換到右邊", () => {
    expect(placeCard({ left: 20, top: 300, width: 200, height: 200 }, card, view, "left").side).toBe("right");
  });
  it("東西佔滿整個畫面也不會跑出去", () => {
    const s = placeCard({ left: 0, top: 0, width: 1440, height: 900 }, card, view, "top");
    expect(s.top).toBeGreaterThanOrEqual(44);
    expect(s.top + card.height).toBeLessThanOrEqual(900);
  });
});

describe("做到哪裡", () => {
  it("壞掉的紀錄當沒看過", () => {
    expect(readGuide("{oops")).toMatchObject({ seen: false, road: null, marks: {} });
    expect(readGuide('{"marks":{"ai":"done","x":1},"acks":[1,"a"]}')).toMatchObject({ marks: { ai: "done" }, acks: ["a"] });
  });
  it("練習到一半重新整理：回到原本的專案，不會停在練習場", () => {
    expect(readGuide('{"seen":true,"road":"practice","lesson":"keys"}')).toMatchObject({ seen: true, road: null, lesson: null });
  });
});

describe("幫我示範", () => {
  it("演到一半換課、離開練習場：後面的動作不做；下一次照常", async () => {
    vi.useFakeTimers();
    const cut = vi.fn();
    const demo = async () => {
      await wait(870);
      cut();
    };
    const first = show(demo);
    await vi.advanceTimersByTimeAsync(300);
    stopShow();
    await vi.advanceTimersByTimeAsync(2000);
    expect([await first, cut.mock.calls.length]).toEqual([false, 0]);
    const next = show(demo);
    await vi.advanceTimersByTimeAsync(2000);
    expect([await next, cut.mock.calls.length]).toEqual([true, 1]);
    vi.useRealTimers();
  });
  it("最後一個動作做完、還在給他看的時候離開：也算沒演完，不會去復原", async () => {
    vi.useFakeTimers();
    const run = show(async () => void (await wait(100)));
    stopShow();
    await vi.advanceTimersByTimeAsync(200);
    expect(await run).toBe(false);
    vi.useRealTimers();
  });
});

describe("第一章是不是試音", () => {
  it("試音才圈剪刀，正片的開場不圈", () => {
    for (const x of ["試音", "開錄前的試音與閒聊", "麥克風測試", "Mic check", "Soundcheck", "マイクテスト"]) expect(isSoundcheck(x)).toBe(true);
    for (const x of ["蛋餅、奶茶與唱歌老闆", "心理測試", "開場", "Opening"]) expect(isSoundcheck(x)).toBe(false);
  });
});

describe("練習片段", () => {
  const line = (i: number, len = 4000) => ({ text: `第${i}句`, startMs: i * 5000, endMs: i * 5000 + len, words: [{ text: `第${i}`, startMs: i * 5000, endMs: i * 5000 + 2000 }, { text: "句", startMs: i * 5000 + 2000, endMs: i * 5000 + len }] });
  const tr = buildTranscript(Array.from({ length: 60 }, (_, i) => line(i)), 300_000);

  it("從第一分鐘之後切一段八十秒左右，頭尾都在句子上", () => {
    const w = pickWindow(tr)!;
    expect(w.endMs - w.startMs).toBeGreaterThan(60_000);
    expect(w.endMs - w.startMs).toBeLessThan(95_000);
    expect(w.startMs).toBeGreaterThanOrEqual(28_000);
    const c = clipOf(tr, w);
    expect(c.transcript.words[0].startMs).toBeGreaterThanOrEqual(0);
    expect(Math.max(...c.transcript.sentences.map((x) => x.endMs))).toBeLessThanOrEqual(c.transcript.durationMs);
    // 編號從零開始、連著，畫面靠這個找字
    expect(c.transcript.words.map((x) => x.id)).toEqual(c.transcript.words.map((_, i) => i));
    expect(c.chapters).toHaveLength(4);
    expect(c.chapters[0].startMs).toBe(0);
    expect(c.chapters[3].endMs).toBe(c.transcript.durationMs);
  });
  it("太短就不切，改用內建的示範", () => {
    expect(pickWindow(buildTranscript([line(0), line(1)], 10_000))).toBeNull();
  });
});
