// 最後更新：2026-12-31 04:55（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：能重做的也存、對檔案裡寫的那一份
import { describe, expect, it } from "vitest";
import { keepable, type Patch } from "./edits";
import { KEEP_STEPS, pack, unpack, type History } from "./history";

const M = "m1";
const snap = (n: number) => ({ timeline: null, effects: [], markers: [{ id: `k${n}`, ms: n }], sections: [], sound: null, stems: null }) as unknown as Patch["after"];
const step = (n: number, more: Partial<Patch> = {}): Patch => ({ label: `第 ${n} 步`, mediaId: M, before: snap(n - 1), after: snap(n), follow: false, ...more });
const steps = (n: number) => Array.from({ length: n }, (_, i) => step(i + 1));
/** 跟存進瀏覽器再讀出來一樣：只剩資料。 */
const stored = (past: Patch[], future: Patch[] = []): History => JSON.parse(JSON.stringify(pack(M, { past, future })));
const names = (h: History) => h.past.map((i) => h.pool[i].label);
const labels = (h: History, now: unknown) => {
  const x = unpack(h, [now as Patch["after"]]);
  return x && [x.past.map((p) => p.label), x.future.map((p) => p.label)];
};

describe("復原紀錄", () => {
  it("存起來再讀回來，一步都不少；太多步只留最近的", () => {
    expect(unpack(stored(steps(3)), [snap(3)])!.past).toEqual(steps(3));
    const many = stored(steps(KEEP_STEPS + 5));
    expect(many.past).toHaveLength(KEEP_STEPS);
    expect(names(many)[0]).toBe("第 6 步");
  });

  it("退掉、還能重做的也一起回來", () => {
    const [a, b, c] = steps(3);
    expect(labels(stored([a], [c, b]), snap(1))).toEqual([["第 1 步"], ["第 3 步", "第 2 步"]]);
    expect(labels(stored([], [c, b, a]), snap(0))).toEqual([[], ["第 3 步", "第 2 步", "第 1 步"]]);
  });

  it("開回來的樣子是中間某一步之後：從那一步接，後面的放在重做；都對不上就不接", () => {
    expect(labels(stored(steps(4)), snap(2))).toEqual([["第 1 步", "第 2 步"], ["第 4 步", "第 3 步"]]);
    expect(unpack(stored(steps(4)), [snap(99)])).toBeNull();
  });

  it("對的是檔案裡寫的，或讀進來的，有一個一樣就算", () => {
    expect(unpack(stored(steps(4)), [snap(99), snap(4)])!.past).toHaveLength(4);
  });

  it("欄位順序不同、多了沒寫的欄位，都算一樣", () => {
    const { markers, ...rest } = snap(2);
    expect(labels(stored(steps(2)), { ...rest, markers, extra: undefined })![0]).toHaveLength(2);
  });

  it("別集的那一步不收，退到它就停", () => {
    expect(names(stored([step(1), step(2, { mediaId: "m2" }), step(3)]))).toEqual(["第 3 步"]);
  });

  it("順手換掉的東西：說得出怎麼換回去的一起回來；說不出的，退到它就停", () => {
    let name = "新";
    keepable<{ was: string; now: string }>("test-name", (_id, x) => ({ undo: () => void (name = x.was), redo: () => void (name = x.now), keep: () => ({ kind: "test-name", data: x }) }));
    const side = { undo: () => {}, redo: () => {}, keep: () => ({ kind: "test-name", data: { was: "舊", now: "新" } }) };
    const [one] = unpack(stored([step(1, { side })]), [snap(1)])!.past;
    one.side!.undo();
    expect(name).toBe("舊");
    one.side!.redo();
    expect(name).toBe("新");
    const mute = { undo: () => {}, redo: () => {} };
    expect(names(stored([step(1), step(2, { side: mute }), step(3)]))).toEqual(["第 3 步"]);
    // 新版不認得的種類也一樣：從它後面開始才算數
    const odd = { ...side, keep: () => ({ kind: "no-such", data: 1 }) };
    expect(labels(stored([step(1), step(2, { side: odd }), step(3)]), snap(3))).toEqual([["第 3 步"], []]);
  });
});
