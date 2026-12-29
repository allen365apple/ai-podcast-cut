// 最後更新：2026-12-29 20:59（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：測試：在精華剪字、取名字都不會記成正片剪掉一段
import { beforeEach, describe, expect, it } from "vitest";
import { enrichAnalysis, restoreEdits, type StoredAnalysis } from "../pipeline/persist";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { newTimeline, type Timeline } from "../tracks/model";
import { cutOnTrack, cutSource, restoreSource, setClip, splitAt } from "../tracks/ops";
import { journalOf, noteJoin, useJournal, withOrigin } from "./store";

const M = "m";
const DUR = 10_000;
const e = () => useEdits.getState();
const tl = (): Timeline => e().timelines[M] ?? newTimeline(M, DUR);
const cut = (a: number, b: number, merge?: string) => e().commit(M, "剪掉", { timeline: cutSource(tl(), M, [{ startMs: a, endMs: b }]) }, true, merge);
const back = (a: number, b: number) => e().commit(M, "放回來", { timeline: restoreSource(tl(), M, { startMs: a, endMs: b }, DUR) });
const events = () => journalOf(M)?.events ?? [];
const r = (startMs: number, endMs: number) => ({ startMs, endMs });

beforeEach(() => {
  useEdits.setState({ timelines: {}, effects: {}, markers: {}, sections: {}, sounds: {}, stems: {}, past: [], future: [], follow: true });
  useJournal.setState({ byMedia: {} });
  useProject.setState({ media: [{ id: M, path: "/x/a.wav", name: "a.wav", fingerprint: "", probe: { duration_ms: DUR } as never, analysis: "none" }], activeMediaId: M, analysis: {} });
});

describe("跟著修改記", () => {
  it("剪一刀記一筆；沒特別標的算時間軸上剪的", () => {
    cut(1000, 2000);
    expect(events()).toMatchObject([{ n: 1, origin: "timeline", removed: [r(1000, 2000)], restored: [] }]);
  });

  it("標了從哪裡下手就照標的；包好幾層以最外面為準", () => {
    withOrigin("words", () => cut(1000, 2000));
    withOrigin("ai", () => withOrigin("words", () => cut(3000, 4000)));
    cut(5000, 6000);
    expect(events().map((x) => x.origin)).toEqual(["words", "ai", "timeline"]);
  });

  /** 秒：一段接一段放在主軌。 */
  const put = (...list: [number, number][]) => {
    let at = 0;
    const clips = list.map(([a, b], i) => ({ id: `c${i}`, mediaId: M, inMs: a, outMs: b, startMs: (at += b - a) - (b - a) }));
    e().commit(M, "移動片段", { timeline: { autoJoin: true, tracks: [{ id: "main", kind: "main", clips }] } });
  };

  it("在精華剪字：正片沒有少，不記", () => {
    put([6000, 9000], [0, DUR]);
    withOrigin("words", () => e().commit(M, "剪掉", { timeline: cutOnTrack(tl(), "main", 1000, 2000) }));
    expect(events()).toEqual([]);
  });

  it("搬到前面的一段取名字：聲音沒動，不記", () => {
    put([6000, 9000], [0, 6000], [9000, DUR]);
    e().commit(M, "取名字", { timeline: setClip(tl(), ["c0"], { name: "開頭精華" }) });
    expect(events()).toEqual([]);
  });

  it("放回來記在 restored", () => {
    cut(1000, 3000);
    back(1000, 1500);
    expect(events()[1]).toMatchObject({ removed: [], restored: [r(1000, 1500)] });
  });

  it("切開、改別的東西不記", () => {
    e().commit(M, "分割", { timeline: splitAt(tl(), 5000, ["c0"]) });
    e().commit(M, "標記", { markers: [{ id: "k", ms: 1, title: "" }] });
    expect(events()).toEqual([]);
  });

  it("同一次連續調整併成一筆：紀錄是從頭到現在的差別", () => {
    cut(1000, 2000);
    cut(2000, 2050, "nudge:1");
    cut(2050, 2100, "nudge:1");
    expect(e().past).toHaveLength(2);
    expect(events()).toHaveLength(2);
    expect(events()[1].removed).toEqual([r(2000, 2100)]);
  });

  it("復原標成 undone，重做拿掉；復原別的修改不影響", () => {
    cut(1000, 2000);
    e().commit(M, "標記", { markers: [{ id: "k", ms: 1, title: "" }] });
    e().undo();
    expect(events()[0].undone).toBeUndefined();
    e().undo();
    expect(events()[0].undone).toBe(true);
    e().redo();
    expect(events()[0].undone).toBeUndefined();
  });

  it("復原之後做了別的事：被復原的那一筆留著標記", () => {
    cut(1000, 2000);
    e().undo();
    cut(4000, 5000);
    expect(events().map((x) => [x.n, !!x.undone])).toEqual([[1, true], [2, false]]);
  });

  it("好幾筆事後併成一筆（AI 一個工具連做幾刀）：復原時一起標", () => {
    cut(1000, 2000);
    const before = e().past.length;
    cut(3000, 4000);
    cut(5000, 6000);
    const { past } = e();
    const made = past.slice(before);
    useEdits.setState({ past: [...past.slice(0, before), { ...made[made.length - 1], label: "AI", before: made[0].before }] });
    e().undo();
    expect(events().map((x) => !!x.undone)).toEqual([false, true, true]);
  });

  it("復原紀錄滿了之後照樣記，也不會把別筆的紀錄算到新的一筆頭上", () => {
    cut(1000, 2000);
    for (let i = 0; i < 205; i++) e().commit(M, "標記", { markers: [{ id: `k${i}`, ms: i, title: "" }] });
    expect(e().past).toHaveLength(200);
    cut(3000, 4000);
    e().commit(M, "標記", { markers: [] });
    e().undo();
    expect(events().map((x) => !!x.undone)).toEqual([false, false]);
    e().undo();
    expect(events().map((x) => !!x.undone)).toEqual([false, true]);
  });

  it("讀檔、清掉不算修改", () => {
    e().load(M, { timeline: cutSource(newTimeline(M, DUR), M, [r(1, 500)]) });
    e().clear(M);
    expect(events()).toEqual([]);
  });
});

describe("存檔與讀檔", () => {
  it("紀錄跟著專案檔存、讀回來一樣", () => {
    withOrigin("words", () => cut(1000, 2000));
    noteJoin(M, r(1000, 2000), r(1000, 2300), "接在句尾", 5);
    const rec = JSON.parse(JSON.stringify(enrichAnalysis({})[M])) as StoredAnalysis;
    const saved = journalOf(M);
    useJournal.setState({ byMedia: {} });
    restoreEdits(M, rec);
    expect(journalOf(M)).toEqual(saved);
    expect(journalOf(M)?.joins[0]).toMatchObject({ proposed: r(1000, 2300), reason: "接在句尾" });
  });

  it("沒開過的錄音，檔案裡原有的紀錄照留", () => {
    const journal = { v: 1, next: 2, events: [{ n: 1, at: 1, origin: "words", removed: [r(0, 5)], restored: [] }], joins: [], outlines: [] };
    expect((enrichAnalysis({ other: { journal } }).other as StoredAnalysis).journal).toEqual(journal);
  });

  it("讀到沒有紀錄的檔：把上一個的清掉", () => {
    cut(1000, 2000);
    restoreEdits(M, {});
    expect(journalOf(M)).toBeNull();
  });
});
