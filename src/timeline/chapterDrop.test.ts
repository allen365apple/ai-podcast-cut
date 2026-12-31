// 最後更新：2026-12-31 08:33（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：分界塗在句子的前半、後半，放到那一章前面都不會落在別章的句子前
import { beforeEach, describe, expect, it, vi } from "vitest";

const info = vi.fn();
vi.mock("../api", () => ({ api: {}, errMessage: String }));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: (m: string) => info(m), success: vi.fn(), undo: vi.fn() } }));
vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn() }));

import { buildCues } from "../analysis/captions";
import { applySections, cutRangeOf } from "../analysis/outline";
import type { Sentence, Transcript, Word } from "../analysis/types";
import { chapterRows } from "../store/chapterRows";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { blocksOf, shownOf } from "../transcript/copies";
import { sectionsOfParts } from "../tracks/chapterize";
import { derivedOf, editTimeline } from "../tracks/current";
import { sectionRuns } from "../tracks/sections";
import { cutRanges } from "./actions";
import { canDrop, canLift, dropChapter, slotAt, slotMs, slotName } from "./chapterDrop";
import { moveSelected } from "./moveTo";

const M = "m";
/** 12 句，一句 5 個字，句子中間停 3 秒（章節之間常有的長停頓）；每 3 句一章，一共 4 章。 */
const words = Array.from({ length: 60 }, (_, i): Word => ({ id: i, segId: 0, text: String.fromCharCode(0x4e00 + i), norm: "", startMs: i * 1000 + Math.floor(i / 5) * 3000, endMs: i * 1000 + Math.floor(i / 5) * 3000 + 800, prob: 1 }));
const sentences = Array.from({ length: 12 }, (_, i): Sentence => ({ id: i, wordIds: [0, 1, 2, 3, 4].map((x) => i * 5 + x), startMs: words[i * 5].startMs, endMs: words[i * 5 + 4].endMs, endsWithQuestion: false }));
const TR = { words, sentences, segments: [], vad: [], durationMs: 96_000, language: "zh", model: "" } as Transcript;
const SECTIONS = sectionsOfParts([0, 3, 6, 9].map((from) => ({ from, to: from + 2 })), TR, 96_000).map((x, i) => ({ ...x, title: "甲乙丙丁"[i] }));
const rows = () => chapterRows(applySections(null, SECTIONS, TR), derivedOf(M), TR, SECTIONS);
const names = () => rows().map((r) => `${r.named?.name ?? r.part!.title}${r.of > 1 ? r.nth : ""}`).join("");
const at = (name: string) => rows().findIndex((r) => `${r.named?.name ?? r.part!.title}${r.of > 1 ? r.nth : ""}` === name);
const drag = (name: string, g: number) => dropChapter(M, rows(), at(name), g);
const blocks = () => blocksOf(TR, shownOf(TR, derivedOf(M)), derivedOf(M)).flatMap((p) => p.sentences);
const order = () => blocks().map((s) => s.id);
const srt = () => buildCues({ words, sentences, keeps: derivedOf(M).keeps });
const clips = () => derivedOf(M).tl.tracks[0].clips.map((c) => [c.startMs, c.inMs, c.outMs]);
const undo = () => useEdits.getState().undo();
const steps = () => useEdits.getState().past.length;
const pickRows = (from: number, to: number) => useTimeline.getState().setWords(cutRangeOf(TR, from, to));

beforeEach(() => {
  info.mockClear();
  useEdits.setState({ timelines: {}, effects: {}, markers: {}, sections: { [M]: SECTIONS }, past: [], future: [] });
  useProject.setState({ activeMediaId: M, media: [{ id: M, name: M, path: "/m", probe: { duration_ms: 96_000 } }] as never });
  useTranscript.setState({ byMedia: { [M]: TR } });
  useTimeline.getState().clearSelection();
});

describe("章節直接拖", () => {
  it("往前、往後、最前面、最後面：清單、逐字稿、字幕同一個順序，一次復原就回來", () => {
    for (const [who, g, want] of [["丙", 1, "甲丙乙丁"], ["甲", 3, "乙丙甲丁"], ["丁", 0, "丁甲乙丙"], ["乙", 4, "甲丙丁乙"]] as const) {
      expect(names()).toBe("甲乙丙丁");
      expect(drag(who, g)).toBe(true);
      expect(names()).toBe(want);
      expect(derivedOf(M).outMs).toBe(96_000);
      const lines = [...want].flatMap((x) => [0, 1, 2].map((k) => "甲乙丙丁".indexOf(x) * 3 + k));
      expect(order()).toEqual(lines);
      expect(srt().map((c) => c.text).join("")).toBe(lines.flatMap((i) => sentences[i].wordIds).map((id) => words[id].text).join(""));
      expect(steps()).toBe(1);
      undo();
    }
  });

  it("跟選起整章、按「搬到…」點那一句，切出來的片段一模一樣", () => {
    for (const [who, from, g] of [["丙", 6, 1], ["甲", 0, 3], ["甲", 0, 2]] as const) {
      drag(who, g);
      const dragged = clips();
      undo();
      pickRows(from, from + 2);
      moveSelected(blocks().find((s) => s.id === g * 3)!);
      expect(clips()).toEqual(dragged);
      undo();
    }
  });

  it("章節之間停很久也切得乾淨：片段切在分界上；AI 自己分的（沒塗顏色）清單也不會多出沒有字的一段", () => {
    drag("丙", 1);
    expect(clips()).toHaveLength(4);
    expect(clips()[1].slice(1)).toEqual([SECTIONS[2].startMs, SECTIONS[2].endMs]);
    const free = [0, 3, 6, 9].map((from, i) => ({ ...applySections(null, SECTIONS, TR)[i], from, to: from + 2, section: undefined }));
    expect(chapterRows(free, derivedOf(M), TR).map((r) => r.part!.from)).toEqual([0, 6, 3, 9]);
    undo();
    // 沒塗顏色，切點是句子自己的停頓
    useEdits.setState({ sections: {} });
    dropChapter(M, chapterRows(free, derivedOf(M), TR), 2, 1);
    expect(chapterRows(free, derivedOf(M), TR).map((r) => [r.part!.from, r.of])).toEqual([[0, 1], [6, 1], [3, 1], [9, 1]]);
  });

  it("分界塗在句子中間：句子不會切斷，名條也不留一小截；一次復原連分界一起回來", () => {
    // 乙從第 4 句講到一半才塗、丙從第 6 句快講完就塗
    const off = SECTIONS.map((x) => ({ ...x }));
    off[0].endMs = off[1].startMs = sentences[3].startMs + 1500;
    off[1].endMs = off[2].startMs = sentences[5].endMs - 1200;
    useEdits.setState({ sections: { [M]: off } });
    const list = () => chapterRows(applySections(null, useEdits.getState().sections[M], TR), derivedOf(M), TR, useEdits.getState().sections[M]);
    expect(dropChapter(M, list(), 1, 4)).toBe(true);
    expect(list().map((r) => r.part!.title).join("")).toBe("甲丙丁乙");
    expect(sectionRuns(derivedOf(M), useEdits.getState().sections[M]).map((r) => r.id)).toEqual([off[0], off[2], off[3], off[1]].map((x) => x.id));
    expect(clips()).toHaveLength(3);
    expect(order()).toEqual([0, 1, 2, 6, 7, 8, 9, 10, 11, 3, 4, 5]);
    undo();
    expect(useEdits.getState().sections[M]).toEqual(off);
    // 放到它前面也一樣：目的地的分界跟著對齊
    expect(dropChapter(M, list(), 3, 1)).toBe(true);
    expect(sectionRuns(derivedOf(M), useEdits.getState().sections[M]).map((r) => r.id)).toEqual([off[0], off[3], off[1], off[2]].map((x) => x.id));
    expect(order()).toEqual([0, 1, 2, 9, 10, 11, 3, 4, 5, 6, 7, 8]);
  });

  it("分界塗在句子的前半或後半：放到那一章前面、後面，都不會把隔壁章的那一句留在另一邊", () => {
    for (const k of [0.1, 0.3, 0.6, 0.9]) {
      const off = SECTIONS.map((x) => ({ ...x }));
      // 乙從第 4 句、丙從第 7 句、丁從第 10 句講到 k 的地方才塗
      for (const [i, line] of [[1, 3], [2, 6], [3, 9]]) off[i - 1].endMs = off[i].startMs = Math.round(sentences[line].startMs + (sentences[line].endMs - sentences[line].startMs) * k);
      const list = () => chapterRows(applySections(null, useEdits.getState().sections[M], TR), derivedOf(M), TR, useEdits.getState().sections[M]);
      for (const [who, g, want] of [[0, 2, "乙甲丙丁"], [0, 3, "乙丙甲丁"], [3, 1, "甲丁乙丙"], [3, 2, "甲乙丁丙"], [2, 1, "甲丙乙丁"]] as const) {
        useEdits.setState({ timelines: {}, sections: { [M]: off } });
        expect(dropChapter(M, list(), who, g)).toBe(true);
        expect(list().map((r) => `${r.part!.title}${r.of > 1 ? r.nth : ""}`).join("")).toBe(want);
        expect(sectionRuns(derivedOf(M), useEdits.getState().sections[M])).toHaveLength(4);
        for (const [, a, b] of clips()) for (const ms of [a, b]) expect(sentences.some((s) => ms > s.startMs && ms < s.endMs)).toBe(false);
      }
    }
  });

  it("放回自己的前面、後面：沒有差，什麼都不做", () => {
    for (const g of [1, 2]) {
      expect(canDrop(rows(), 1, g)).toBe(false);
      expect(drag("乙", g)).toBe(false);
    }
    expect(steps()).toBe(0);
    expect(info).not.toHaveBeenCalled();
    expect(useTimeline.getState().words).toBeNull();
  });

  it("分成 1/2、2/2 的一章：拖哪一段都整章一起搬；放在自己旁邊就接回一整章", () => {
    pickRows(10, 10);
    moveSelected(blocks().find((s) => s.id === 4)!);
    expect(names()).toBe("甲乙1丁1乙2丙丁2");
    for (const part of ["乙1", "乙2"]) {
      expect(drag(part, 0)).toBe(true);
      expect(names()).toBe("乙甲丁1丙丁2");
      undo();
      expect(names()).toBe("甲乙1丁1乙2丙丁2");
    }
    expect(drag("丁2", 0)).toBe(true);
    expect(names()).toBe("丁甲乙丙");
    // 照拖之前聽到的先後接起來：第 10 句本來就在前面
    expect(order()).toEqual([10, 9, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
    undo();
    // 緊鄰自己的每一格都接得起來
    for (const g of [at("乙1"), at("乙1") + 1, at("乙2"), at("乙2") + 1]) {
      expect(canDrop(rows(), at("乙2"), g)).toBe(true);
      expect(drag("乙2", g)).toBe(true);
      expect(names()).toMatch(/^甲(乙丁1|丁1乙)丙丁2$/);
      expect(order().filter((i) => i >= 3 && i <= 5)).toEqual([3, 4, 5]);
      undo();
    }
    // 放到別章被隔開的兩段中間：照放
    expect(slotName(rows(), at("丁2"))).toContain("丁 2/2");
  });

  it("剪掉的章節不能拖；放在它前面後面都算同一格", () => {
    cutRanges(M, [cutRangeOf(TR, 3, 5)], "剪");
    expect(rows().map((r) => !!r.at)).toEqual([true, false, true, true]);
    expect(canLift(M, rows()[1])).toBe(false);
    expect(canDrop(rows(), 0, 1)).toBe(false);
    expect(canDrop(rows(), 0, 2)).toBe(false);
    expect(slotMs(rows(), 1)).toBe(slotMs(rows(), 2));
    expect(slotName(rows(), 1)).toBe(slotName(rows(), 2));
    const was = derivedOf(M).outMs;
    drag("丁", 1);
    expect(rows().filter((r) => r.at).map((r) => r.part!.title).join("")).toBe("甲丁丙");
    expect(derivedOf(M).outMs).toBe(was);
  });

  it("取過名字的一段（開頭精華）也拖得動，章節也放得到它前面", () => {
    const tl = derivedOf(M).tl;
    const c = tl.tracks[0].clips[0];
    // 第 7–9 句（丙）複製到最前面、取名
    const src = cutRangeOf(TR, 6, 8);
    const len = src.endMs - src.startMs;
    editTimeline(M, "放", (x) => ({ ...x, tracks: x.tracks.map((k, i) => (i ? k : { ...k, clips: [{ ...c, id: "hi", name: "精華", inMs: src.startMs, outMs: src.endMs, startMs: 0 }, { ...c, startMs: len }] })) }));
    expect(names()).toBe("精華甲乙丙丁");
    expect(drag("精華", 3)).toBe(true);
    expect(names()).toBe("甲乙精華丙丁");
    expect(drag("丁", at("精華"))).toBe(true);
    expect(names()).toBe("甲乙丁精華丙");
    expect(derivedOf(M).outMs).toBe(96_000 + len);
    undo();
    undo();
    expect(names()).toBe("精華甲乙丙丁");
  });

  it("這一軌鎖住：拖不起來，講原因", () => {
    editTimeline(M, "鎖", (x) => ({ ...x, tracks: x.tracks.map((k, i) => (i ? k : { ...k, locked: true })) }));
    expect(canLift(M, rows()[0])).toBe(false);
    expect(info).toHaveBeenCalledWith("這一軌鎖住了");
  });

  it("滑鼠過了一列的中間才算下一格；講得出放在誰前面", () => {
    expect([0, 9, 10, 29, 31].map((y) => slotAt([10, 30], y))).toEqual([0, 0, 1, 1, 2]);
    expect(slotName(rows(), 0)).toBe("最前面");
    expect(slotName(rows(), 2)).toBe("放到「丙」前面");
    expect(slotName(rows(), 4)).toBe("最後面");
    expect(slotMs(rows(), 4)).toBe(96_000);
  });
});
