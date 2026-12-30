// 最後更新：2026-12-31 04:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：復原紀錄存起來再接回去，對不上就不接
import { describe, expect, it } from "vitest";
import { keepable, type Patch } from "./edits";
import { KEEP_STEPS, pack, unpack } from "./history";

const M = "m1";
const snap = (n: number) => ({ timeline: null, effects: [], markers: [{ id: `k${n}`, ms: n }], sections: [], sound: null, stems: null }) as unknown as Patch["after"];
const step = (n: number, more: Partial<Patch> = {}): Patch => ({ label: `第 ${n} 步`, mediaId: M, before: snap(n - 1), after: snap(n), follow: false, ...more });
const steps = (n: number) => Array.from({ length: n }, (_, i) => step(i + 1));
/** 跟存進瀏覽器再讀出來一樣：只剩資料。 */
const stored = (past: Patch[]) => JSON.parse(JSON.stringify(pack(past, M))) as ReturnType<typeof pack>;
const labels = (list: ReturnType<typeof unpack>) => list.map((x) => x.patch.label);

describe("復原紀錄", () => {
  it("存起來再讀回來，一步都不少；太多步只留最近的", () => {
    expect(unpack(stored(steps(3)), snap(3), M).map((x) => x.patch)).toEqual(steps(3));
    const many = stored(steps(KEEP_STEPS + 5));
    expect(many).toHaveLength(KEEP_STEPS);
    expect(many[0].label).toBe("第 6 步");
  });

  it("開回來的樣子是中間某一步之後：從那一步接；都對不上就不接", () => {
    expect(labels(unpack(stored(steps(4)), snap(2), M))).toEqual(["第 1 步", "第 2 步"]);
    expect(unpack(stored(steps(4)), snap(99), M)).toEqual([]);
  });

  it("欄位順序不同、多了沒寫的欄位，都算一樣", () => {
    const { markers, ...rest } = snap(2);
    expect(labels(unpack(stored(steps(2)), { ...rest, markers, extra: undefined } as never, M))).toHaveLength(2);
  });

  it("別集的那一步不收，退到它就停", () => {
    expect(stored([step(1), step(2, { mediaId: "m2" }), step(3)]).map((x) => x.label)).toEqual(["第 3 步"]);
  });

  it("順手換掉的東西：說得出怎麼換回去的一起回來；說不出的，退到它就停", () => {
    let name = "新";
    keepable<{ was: string; now: string }>("test-name", (_id, x) => ({ undo: () => void (name = x.was), redo: () => void (name = x.now), keep: () => ({ kind: "test-name", data: x }) }));
    const side = { undo: () => {}, redo: () => {}, keep: () => ({ kind: "test-name", data: { was: "舊", now: "新" } }) };
    const [one] = unpack(stored([step(1, { side })]), snap(1), M);
    one.patch.side!.undo();
    expect(name).toBe("舊");
    one.patch.side!.redo();
    expect(name).toBe("新");
    const mute = { undo: () => {}, redo: () => {} };
    expect(stored([step(1), step(2, { side: mute }), step(3)]).map((x) => x.label)).toEqual(["第 3 步"]);
    // 新版不認得的種類也一樣：從它後面開始才算數
    const odd = { ...side, keep: () => ({ kind: "no-such", data: 1 }) };
    expect(labels(unpack(stored([step(1), step(2, { side: odd }), step(3)]), snap(3), M))).toEqual(["第 3 步"]);
  });
});
