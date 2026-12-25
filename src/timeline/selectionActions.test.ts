// 最後更新：2026-12-26 00:39（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：用文字剪輯的測試
import { beforeEach, describe, expect, it } from "vitest";
import type { Transcript } from "../analysis/types";
import { useDecisions } from "../store/decisions";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { cutSelection, cutsOf, keepOnlySelection, restoreSelection, toggleWord } from "./selectionActions";

const words = Array.from({ length: 10 }, (_, i) => ({ id: i, startMs: i * 300, endMs: i * 300 + 200, text: "字", prob: 1 }));
const transcript = { words, sentences: [{ id: 0, wordIds: words.map((w) => w.id), startMs: 0, endMs: 2900, endsWithQuestion: false }], vad: [], durationMs: 3000, language: "zh", model: "" } as unknown as Transcript;

const ranges = () => cutsOf("m").map((c) => [c.startMs, c.endMs]);
const select = (from: number, to: number) => useTimeline.getState().setSelection({ startMs: words[from].startMs, endMs: words[to].endMs, words: true });

beforeEach(() => {
  useDecisions.getState().clear("m");
  useDecisions.setState({ past: [], future: [], selectedIds: [] });
  useProject.setState({ activeMediaId: "m", media: [{ id: "m", name: "a.wav", path: "/a.wav", probe: { duration_ms: 3000 }, analysis: "ready" }] as never });
  useTranscript.getState().setTranscript("m", transcript);
  useTimeline.setState({ selection: null });
});

describe("用文字剪", () => {
  it("選一段字剪掉：剪除區就是那幾個字，一次復原就回來", () => {
    select(2, 4);
    expect(cutSelection()).toBe(true);
    expect(ranges()).toEqual([[600, 1400]]);
    expect(cutsOf("m")[0].wordIds).toEqual([2, 3, 4]);
    expect(useTimeline.getState().selection).toBeNull();
    useDecisions.getState().undo();
    expect(ranges()).toEqual([]);
  });

  it("一個字一個字刪：併成一段，字中間的停頓不會留下來", () => {
    for (const i of [2, 3, 4]) {
      select(i, i);
      cutSelection();
    }
    expect(ranges()).toEqual([[600, 1400]]);
  });

  it("已經剪掉的再按 Delete 不會變回來，也不會多一筆復原", () => {
    select(2, 4);
    cutSelection();
    const n = useDecisions.getState().past.length;
    select(3, 3);
    expect(cutSelection()).toBe(false);
    expect(ranges()).toEqual([[600, 1400]]);
    expect(useDecisions.getState().past.length).toBe(n);
  });

  it("只放回中間那個字", () => {
    select(2, 4);
    cutSelection();
    select(3, 3);
    expect(restoreSelection()).toBe(true);
    expect(ranges()).toEqual([[600, 900], [1100, 1400]]);
    useDecisions.getState().undo();
    expect(ranges()).toEqual([[600, 1400]]);
  });

  it("沒有選取時，放回點到的那一段剪除", () => {
    select(2, 4);
    cutSelection();
    useDecisions.getState().select([cutsOf("m")[0].id]);
    expect(restoreSelection()).toBe(true);
    expect(ranges()).toEqual([]);
  });

  it("雙擊：剪掉一個字，再雙擊放回那一整段", () => {
    toggleWord("m", words[5]);
    expect(ranges()).toEqual([[1500, 1700]]);
    select(5, 7);
    cutSelection();
    toggleWord("m", words[6]);
    expect(ranges()).toEqual([]);
  });

  it("只保留選取：頭尾一起剪，是一筆復原", () => {
    select(3, 5);
    expect(keepOnlySelection()).toBe(2);
    expect(ranges()).toEqual([[0, 900], [1700, 3000]]);
    useDecisions.getState().undo();
    expect(ranges()).toEqual([]);
  });
});

describe("選字", () => {
  it("縮到看整集時也不會被吸到別的字", () => {
    useTimeline.setState({ pxPerSec: null, fitPxPerSec: 0.25, snap: { enabled: true, beats: true, seams: true, sentences: true, words: true } });
    useTimeline.getState().setSnapSources({ words, sentences: transcript.sentences, durationMs: 3000 });
    select(3, 3);
    expect(useTimeline.getState().selection).toMatchObject({ startMs: 900, endMs: 1100 });
  });
});
