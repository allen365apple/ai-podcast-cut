// 最後更新：2026-12-29 17:21（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：補測試：一刀是好幾個動作剪出來的，算剪掉最多的
import { describe, expect, it } from "vitest";
import type { Cut } from "../analysis/cuts";
import { cutWordIds } from "../analysis/cuts";
import type { Word } from "../analysis/types";
import type { Journal } from "./model";
import { buildNotes, joinWords, NOTES_SCHEMA, stamp, stats, summaryLines, type NotesInput } from "./report";

// 自編的句子：每個字 200 毫秒，字與字之間停 100 毫秒
const TEXT = ["今天", "天氣", "很好", "嗯", "那個", "我們", "開始", "吧", "OK", "go", "好", "結束"];
const words: Word[] = TEXT.map((text, id) => ({ id, segId: 0, text, norm: text, startMs: id * 300, endMs: id * 300 + 200, prob: 1 }));
const cut = (startMs: number, endMs: number, join?: Cut["join"]): Cut => ({ id: `cut:${startMs}`, startMs, endMs, wordIds: cutWordIds(words, { startMs, endMs }), ...(join ? { join } : {}) });
const r = (startMs: number, endMs: number) => ({ startMs, endMs });
const base = (over: Partial<NotesInput>): NotesInput => ({ name: "第 1 集", mediaName: "rec.wav", durationMs: 3600, outMs: 3000, words, cuts: [], sections: [], journal: null, app: "9.9.9", at: "2026-01-02T03:04:05.000Z", ...over });
const journal = (over: Partial<Journal>): Journal => ({ v: 1, next: 99, events: [], joins: [], outlines: [], ...over });

describe("小工具", () => {
  it("中文連著排，英文之間空一格", () => {
    expect(joinWords(words.slice(6, 11))).toBe("開始吧OK go好");
  });
  it("中位數與四分位", () => {
    expect(stats([])).toBeNull();
    expect(stats([40, 10, 30, 20])).toEqual({ n: 4, median: 25, p25: 18, p75: 33 });
  });
  it("檔名用的時間", () => {
    expect(stamp(new Date(2026, 0, 2, 3, 4))).toBe("20260102-0304");
  });
});

describe("一刀是誰剪的", () => {
  const ev = (n: number, origin: Journal["events"][number]["origin"], a: number, b: number) => ({ n, at: n, origin, removed: [r(a, b)], restored: [] });
  it("先剪一小句、後來整章剪掉：算整章", () => {
    const events = [ev(1, "words", 860, 1160), ev(2, "chapter", 0, 860), ev(3, "chapter", 1160, 3000)];
    expect(buildNotes(base({ cuts: [cut(0, 3000)], journal: journal({ events }) })).cuts[0].how).toEqual(["chapter", "words"]);
  });
  it("開始記錄之前就剪好、後來只微調的，還是不知道怎麼剪的", () => {
    expect(buildNotes(base({ cuts: [cut(860, 1510)], journal: journal({ events: [ev(1, "nudge", 1460, 1510)] }) })).cuts[0].how).toEqual(["unknown", "nudge"]);
  });
});

describe("每一刀", () => {
  // 剪掉「嗯 那個」：字是 900–1400，刀口 860–1460
  const c = cut(860, 1460);

  it("剪掉的字、前後留下的話、刀口離字多遠", () => {
    const n = buildNotes(base({ cuts: [c] }));
    expect(n.schema).toBe(NOTES_SCHEMA);
    expect(n.cuts[0]).toMatchObject({ kind: "words", text: "嗯那個", wordCount: 2, before: "今天天氣很好", after: "我們開始吧OK go好結束", lenMs: 600 });
    // 第一個被剪的字 900 開始、刀從 860 下：多剪 40；最後一個字 1400 結束、剪到 1460：多剪 60
    expect(n.cuts[0].edges).toEqual({ leadMs: 40, tailMs: 60, gapBeforeMs: 60, gapAfterMs: 40 });
    expect(n.cuts[0].pause).toEqual({ leftMs: 100 });
    expect(n.episode).toMatchObject({ name: "第 1 集", cutCount: 1, cutMs: 600, recorded: false });
  });

  it("沒有過程紀錄：怎麼剪的是 unknown", () => {
    expect(buildNotes(base({ cuts: [c] })).cuts[0].how).toEqual(["unknown"]);
  });

  it("有紀錄：怎麼剪的照先後列，第一次剪的範圍跟最後不同會寫出來", () => {
    const j = journal({
      events: [
        { n: 1, at: 1000, origin: "words", removed: [r(860, 1160)], restored: [] },
        { n: 2, at: 2000, origin: "nudge", removed: [r(1160, 1460)], restored: [] },
        { n: 3, at: 3000, origin: "timeline", removed: [r(2000, 2100)], restored: [], undone: true },
      ],
    });
    const n = buildNotes(base({ cuts: [c], journal: j }));
    expect(n.cuts[0].how).toEqual(["words", "nudge"]);
    expect(n.cuts[0].first).toEqual(r(860, 1160));
    expect(n.cuts[0].touches).toBe(2);
    expect(n.episode.recorded).toBe(true);
    expect(n.episode.recordedFrom).toBe(new Date(1000).toISOString());
    expect(n.habits.undone).toBe(1);
    expect(n.habits.byHow).toEqual({ words: { count: 1, ms: 600 } });
  });

  it("只剪掉停頓：原本停多久、剪完剩多久", () => {
    const longer = words.map((w) => (w.id >= 3 ? { ...w, startMs: w.startMs + 2000, endMs: w.endMs + 2000 } : w));
    const pause: Cut = { id: "cut:900", startMs: 900, endMs: 2700, wordIds: [] };
    const n = buildNotes(base({ words: longer, cuts: [pause] }));
    expect(n.cuts[0]).toMatchObject({ kind: "pause", text: "", before: "今天天氣很好", pause: { wasMs: 2100, leftMs: 300 } });
    expect(n.habits.pauseCuts.count).toBe(1);
    expect(n.cuts[0].edges).toBeUndefined();
  });

  it("落在哪一章", () => {
    const n = buildNotes(base({ cuts: [c], sections: [{ id: "s", color: 0, title: "開場", startMs: 0, endMs: 2000 }] }));
    expect(n.cuts[0].chapter).toBe("開場");
    expect(n.chapters).toEqual([{ title: "開場", startMs: 0, endMs: 2000 }]);
  });

  it("很長的一刀只留頭尾的字", () => {
    const many: Word[] = Array.from({ length: 600 }, (_, id) => ({ id, segId: 0, text: "字", norm: "字", startMs: id * 100, endMs: id * 100 + 80, prob: 1 }));
    const big: Cut = { id: "cut:0", startMs: 1000, endMs: 59000, wordIds: cutWordIds(many, r(1000, 59000)) };
    const n = buildNotes(base({ words: many, cuts: [big], durationMs: 60000 }));
    expect(n.cuts[0].text.length).toBeLessThan(380);
    expect(n.cuts[0].text).toContain("……");
    expect(n.cuts[0].wordCount).toBe(580);
    expect(n.habits.lengths.over30s).toEqual({ count: 1, ms: 58000 });
  });
});

describe("AI 的提議跟最後的差別", () => {
  it("接順之後又自己調：記下 AI 建議的範圍與之後挪了多少", () => {
    // 原本剪 860–1460，AI 建議剪到 1760，之後人把結尾挪早 50
    const c = cut(860, 1710, { base: r(860, 1460), reason: "接在句尾", hand: true });
    const j = journal({ joins: [{ at: 5, cut: r(860, 1460), proposed: r(860, 1760), reason: "接在句尾" }] });
    const n = buildNotes(base({ cuts: [c], journal: j }));
    expect(n.cuts[0].join).toEqual({ baseStartMs: 860, baseEndMs: 1460, shiftStartMs: 0, shiftEndMs: 250, aiReason: "接在句尾", aiStartMs: 860, aiEndMs: 1760, hand: true });
    expect(n.ai.joins[0]).toMatchObject({ same: false, kept: false, final: r(860, 1710) });
    expect(n.habits.joins).toMatchObject({ asked: 1, same: 0, keptAsProposed: 0, adjustedAfter: 1, shiftEndMs: { n: 1, median: -50 } });
  });

  it("照 AI 的用、AI 說原本就順、後來整段放回來", () => {
    const j = journal({
      joins: [
        { at: 1, cut: r(860, 1460), proposed: r(860, 1760), reason: "a" },
        { at: 2, cut: r(2400, 2700), proposed: r(2400, 2700), reason: "" },
        { at: 3, cut: r(3000, 3200), proposed: r(3000, 3300), reason: "b" },
      ],
    });
    const n = buildNotes(base({ cuts: [cut(860, 1760, { base: r(860, 1460), reason: "a" }), cut(2400, 2700)], journal: j }));
    expect(n.ai.joins.map((x) => [x.same, x.kept, !!x.final])).toEqual([[false, true, true], [true, true, true], [false, false, false]]);
    expect(n.habits.joins).toMatchObject({ asked: 3, same: 1, keptAsProposed: 1, adjustedAfter: 0, shiftEndMs: null });
  });

  it("自己按早一點晚一點調的（沒有經過 AI）", () => {
    const n = buildNotes(base({ cuts: [cut(860, 1510, { base: r(860, 1460), reason: "", hand: true })] }));
    expect(n.cuts[0].join).toEqual({ baseStartMs: 860, baseEndMs: 1460, shiftStartMs: 0, shiftEndMs: 50, hand: true });
    expect(n.habits.nudged).toMatchObject({ count: 1, shiftEndMs: { median: 50 } });
  });

  it("AI 分的章節：每一段、每個小重點最後剪掉多少", () => {
    const j = journal({
      outlines: [
        { at: 1, note: "舊的", parts: [{ title: "x", startMs: 0, endMs: 10, points: [] }] },
        {
          at: 86_400_000,
          note: "前兩段併起來",
          parts: [{ title: "開場", startMs: 0, endMs: 2000, points: [{ title: "試音", chat: true, startMs: 860, endMs: 1460 }, { title: "正題", chat: false, startMs: 1500, endMs: 2000 }] }],
        },
      ],
    });
    const n = buildNotes(base({ cuts: [cut(860, 1460)], journal: j }));
    expect(n.ai.outline).toMatchObject({ note: "前兩段併起來", parts: [{ title: "開場", cutPct: 0.3, points: [{ title: "試音", chat: true, cutPct: 1 }, { title: "正題", cutPct: 0 }] }] });
    expect(n.habits.chat).toEqual({ flagged: 1, cut: 1, plainCut: 0 });
  });
});

describe("剪了又放回來", () => {
  it("放回來、最後也沒剪的才算；調刀口的小進小出不算", () => {
    const j = journal({
      events: [
        { n: 1, at: 1, origin: "chapter", removed: [r(860, 2700)], restored: [] },
        { n: 2, at: 2, origin: "words", removed: [], restored: [r(1460, 2700)] },
        { n: 3, at: 3, origin: "nudge", removed: [], restored: [r(1410, 1460)] },
      ],
    });
    const n = buildNotes(base({ cuts: [cut(860, 1410)], journal: j }));
    expect(n.regrets).toEqual([{ startMs: 1460, endMs: 2700, lenMs: 1240, text: "我們開始吧OK", cutBy: ["chapter"], backBy: "words" }]);
    expect(n.habits.regrets).toEqual({ count: 1, ms: 1240 });
  });
});

describe("給人看的摘要", () => {
  it("幾行重點", () => {
    const j = journal({ events: [{ n: 1, at: 1, origin: "words", removed: [r(860, 1460)], restored: [] }] });
    const lines = summaryLines(buildNotes(base({ cuts: [cut(860, 1460)], journal: j })));
    expect(lines[0]).toEqual({ key: "這一集剪了 {n} 刀，共 {m} 分鐘", vars: { n: 1, m: "0.0" } });
    expect(lines[1].vars).toEqual({ a: 1, b: 0, c: 0 });
    expect(lines[2].vars).toEqual({ ms: 100 });
  });
  it("開始記錄之前就剪好的另外講，不混進別的裡面", () => {
    const j = journal({ events: [{ n: 1, at: 10, origin: "words", removed: [r(860, 1460)], restored: [] }] });
    const lines = summaryLines(buildNotes(base({ cuts: [cut(860, 1460), cut(2060, 2360)], journal: j })));
    expect(lines.find((l) => l.key.startsWith("開始記錄之前"))?.vars).toEqual({ n: 1 });
    expect(summaryLines(buildNotes(base({ cuts: [cut(860, 1460)], journal: j }))).some((l) => l.key.startsWith("開始記錄之前"))).toBe(false);
  });
});
