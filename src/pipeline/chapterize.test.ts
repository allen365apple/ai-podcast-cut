// 最後更新：2026-12-28 22:12（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：交代 AI 之後：合併的那一刀接回去、復原後名字跟著回來、沒改分段時只換名字
import { beforeEach, describe, expect, it } from "vitest";
import { normalizeOutline } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { shownChapters } from "../store/chapters";
import { applySections, basisOf } from "../analysis/outline";
import { useEdits } from "../store/edits";
import { freeOutlineOf, outlineOf, useOutline } from "../store/outline";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { timelineOf } from "../tracks/current";
import { cutSource } from "../tracks/ops";
import { chapterize } from "./chapterize";

const M = "m1";
const tr = (n: number) => {
  const words = Array.from({ length: n }, (_, i) => ({ id: i, startMs: i * 1000, endMs: i * 1000 + 800, text: "字", prob: 1 }));
  return { words, sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs })), durationMs: n * 1000 } as unknown as Transcript;
};
const outline = (t: Transcript, froms: number[]) => normalizeOutline({ parts: froms.map((from, i) => ({ title: `第${i + 1}段`, summary: "", from, points: [] })) }, t)!;

describe("chapterize", () => {
  beforeEach(() => {
    useOutline.setState({ byMedia: {}, free: {}, view: {}, past: {} });
    useEdits.setState({ past: [], future: [] });
    useEdits.getState().load(M, {});
    useEdits.getState().clear(M);
    useTranscript.setState({ byMedia: { [M]: tr(9) } });
  });

  it("切開、上色是同一筆：復原一次全部回去", () => {
    const t = useTranscript.getState().byMedia[M];
    const past = useEdits.getState().past.length;
    expect(chapterize(M, outline(t, [0, 3, 6]))).toBe(3);
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(timelineOf(M).tracks[0].clips.map((c) => [c.inMs, c.outMs])).toEqual([
      [0, 2900],
      [2900, 5900],
      [5900, 9000],
    ]);
    expect(useEdits.getState().sections[M]).toHaveLength(3);
    useEdits.getState().undo();
    expect(useEdits.getState().sections[M] ?? []).toHaveLength(0);
    expect(timelineOf(M).tracks[0].clips).toHaveLength(1);
  });

  it("面板不會說顏色變了要重新分析；兩種看法都有內容", () => {
    const t = useTranscript.getState().byMedia[M];
    chapterize(M, outline(t, [0, 4]));
    const sections = useEdits.getState().sections[M];
    const main = outlineOf(M)!;
    expect(main.basis).toBe(basisOf(sections, t));
    expect(freeOutlineOf(M)?.basis).toBeUndefined();
    expect(useOutline.getState().view[M]).toBe("color");
    const byColor = applySections(main, sections, t);
    expect(shownChapters(main, freeOutlineOf(M), sections, "color", byColor).parts.map((p) => [p.title, p.section?.color])).toEqual([
      ["第1段", sections[0].color],
      ["第2段", sections[1].color],
    ]);
    expect(shownChapters(main, freeOutlineOf(M), sections, "free", byColor).parts.map((p) => p.title)).toEqual(["第1段", "第2段"]);
  });

  it("再套一次換掉原本的章節顏色，選取清掉", () => {
    const t = useTranscript.getState().byMedia[M];
    chapterize(M, outline(t, [0, 4]));
    useTimeline.getState().setWords({ startMs: 0, endMs: 1000 });
    chapterize(M, outline(t, [0, 2, 6]));
    expect(useEdits.getState().sections[M].map((s) => [s.startMs, s.endMs])).toEqual([
      [0, 1900],
      [1900, 5900],
      [5900, 9000],
    ]);
    expect(useTimeline.getState().words).toBeNull();
  });

  it("逐字稿換過的舊大綱不套用", () => {
    const old = outline(tr(5), [0, 2]);
    expect(chapterize(M, old)).toBe(0);
    expect(useEdits.getState().sections[M] ?? []).toHaveLength(0);
  });
});

describe("chapterize：照交代改過的", () => {
  beforeEach(() => {
    useOutline.setState({ byMedia: {}, free: {}, view: {}, past: {} });
    useEdits.setState({ past: [], future: [] });
    useEdits.getState().load(M, {});
    useEdits.getState().clear(M);
    useTranscript.setState({ byMedia: { [M]: tr(9) } });
  });

  it("沒被改到的段落顏色不變；一筆復原回到改之前；旁邊留著的「AI 自己分」不蓋掉", () => {
    const t = useTranscript.getState().byMedia[M];
    const first = outline(t, [0, 3, 6]);
    chapterize(M, first);
    const old = useEdits.getState().sections[M];
    const past = useEdits.getState().past.length;
    // 第 1、2 段合起來
    expect(chapterize(M, outline(t, [0, 6]), { revise: true })).toBe(2);
    const now = useEdits.getState().sections[M];
    expect(now.map((s) => [s.startMs, s.endMs, s.color])).toEqual([
      [0, 5900, old[0].color],
      [5900, 9000, old[2].color],
    ]);
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(outlineOf(M)?.parts).toHaveLength(2);
    expect(outlineOf(M)?.basis).toBe(basisOf(now, t));
    expect(freeOutlineOf(M)?.parts).toHaveLength(3);
    useEdits.getState().undo();
    expect(useEdits.getState().sections[M]).toEqual(old);
  });

  it("合起來的那兩段中間那一刀接回去；有剪掉東西的交界不接", () => {
    const t = useTranscript.getState().byMedia[M];
    chapterize(M, outline(t, [0, 3, 6]));
    expect(timelineOf(M).tracks[0].clips).toHaveLength(3);
    chapterize(M, outline(t, [0, 6]), { revise: true });
    expect(timelineOf(M).tracks[0].clips.map((c) => [c.inMs, c.outMs])).toEqual([
      [0, 5900],
      [5900, 9000],
    ]);
    // 拆回三段，再在第二個交界剪掉一小塊：合併時那裡不是連著的，不能硬接
    chapterize(M, outline(t, [0, 3, 6]), { revise: true });
    useEdits.getState().commit(M, "剪掉", { timeline: cutSource(timelineOf(M), M, [{ startMs: 5900, endMs: 6100 }]) }, false);
    chapterize(M, outline(t, [0, 3]), { revise: true });
    expect(timelineOf(M).tracks[0].clips.map((c) => [c.inMs, c.outMs])).toEqual([
      [0, 2900],
      [2900, 5900],
      [6100, 9000],
    ]);
  });

  it("大綱不進 undo：復原之後用回被換掉的那一份，重做再換回來", () => {
    const t = useTranscript.getState().byMedia[M];
    // 跟實際流程一樣：AI 的結果先存起來，再照它切開上色
    useOutline.getState().set(M, outline(t, [0, 3, 6]));
    chapterize(M, outline(t, [0, 3, 6]));
    chapterize(M, outline(t, [0, 6]), { revise: true });
    expect(outlineOf(M)?.parts.map((p) => p.from)).toEqual([0, 6]);
    useEdits.getState().undo();
    expect(outlineOf(M)?.parts.map((p) => p.from)).toEqual([0, 3, 6]);
    expect(outlineOf(M)?.basis).toBe(basisOf(useEdits.getState().sections[M], t));
    useEdits.getState().redo();
    expect(outlineOf(M)?.parts.map((p) => p.from)).toEqual([0, 6]);
    // 一路復原到還沒有章節：用回最早那一份，沒有「照顏色」的記號
    useEdits.getState().undo();
    useEdits.getState().undo();
    expect(useEdits.getState().sections[M] ?? []).toHaveLength(0);
    expect(outlineOf(M)?.parts).toHaveLength(3);
  });
});
