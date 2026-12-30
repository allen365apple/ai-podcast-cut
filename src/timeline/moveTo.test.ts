// 最後更新：2026-12-31 06:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：散在好幾處的一章整章一起搬；復原清單寫得出是哪一句
import { beforeEach, describe, expect, it, vi } from "vitest";

const info = vi.fn();
let at = 0;
vi.mock("../api", () => ({ api: {}, errMessage: String }));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: (m: string) => info(m), success: vi.fn(), undo: vi.fn() } }));
vi.mock("../engine/player", () => ({ heardMs: () => at, seek: (ms: number) => void (at = ms), seekSrc: vi.fn() }));

import type { Sentence, Transcript, Word } from "../analysis/types";
import { buildCues, toSrt } from "../analysis/captions";
import { cutRangeOf } from "../analysis/outline";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { derivedOf } from "../tracks/current";
import { blocksOf, shownOf } from "../transcript/copies";
import { deleteSelected, markedInText, restoreSelected } from "./actions";
import { moveSelected, movingRuns, movingText } from "./moveTo";

const M = "m";
/** 12 句，一句 5 個字，句子中間停 1 秒。 */
const words = Array.from({ length: 60 }, (_, i): Word => ({ id: i, segId: 0, text: String.fromCharCode(0x4e00 + i), norm: "", startMs: i * 1000 + Math.floor(i / 5) * 1000, endMs: i * 1000 + Math.floor(i / 5) * 1000 + 800, prob: 1 }));
const sentences = Array.from({ length: 12 }, (_, i): Sentence => ({ id: i, wordIds: [0, 1, 2, 3, 4].map((x) => i * 5 + x), startMs: words[i * 5].startMs, endMs: words[i * 5 + 4].endMs, endsWithQuestion: false }));
const TR = { words, sentences, segments: [], vad: [], durationMs: 72_000, language: "zh", model: "" } as Transcript;
const sel = useTimeline.getState;
const pick = (from: number, to = from) => sel().setWords({ startMs: sentences[from].startMs, endMs: sentences[to].endMs });
const blocks = () => blocksOf(TR, shownOf(TR, derivedOf(M)), derivedOf(M));
const piece = (i: number) => blocks().flatMap((p) => p.sentences).find((s) => s.id === i)!;
const order = () => blocks().flatMap((p) => p.sentences.map((s) => s.id));
const srt = () => buildCues({ words, sentences, keeps: derivedOf(M).keeps });
const all = Array.from({ length: 12 }, (_, i) => i);

beforeEach(() => {
  info.mockClear();
  useEdits.setState({ timelines: {}, effects: {}, markers: {}, sections: {}, past: [], future: [] });
  useProject.setState({ activeMediaId: M, media: [{ id: M, name: M, path: "/m", probe: { duration_ms: 72_000 } }] as never });
  useTranscript.setState({ byMedia: { [M]: TR } });
  sel().clearSelection();
});

describe("搬到…", () => {
  it("一句搬到前面：逐字稿、字幕的先後和時間都跟著，長度不變，復原一次就回來", () => {
    const was = derivedOf(M).outMs;
    pick(8);
    sel().setMoving(true);
    expect(moveSelected(piece(2))).toBe(true);
    expect(order()).toEqual([0, 1, 8, 2, 3, 4, 5, 6, 7, 9, 10, 11]);
    expect(derivedOf(M).outMs).toBe(was);
    expect(derivedOf(M).cuts).toEqual([]);
    const cues = srt();
    expect(cues.map((c) => c.text).join("")).toBe(order().flatMap((i) => sentences[i].wordIds).map((id) => words[id].text).join(""));
    expect(cues.every((c, i) => c.endMs > c.startMs && (!i || c.startMs >= cues[i - 1].endMs))).toBe(true);
    expect(toSrt(cues)).toContain(words[40].text);
    // 還選著它，播放線在它的開頭，挑位置的那一條收起來
    expect(markedInText()).toEqual({ startMs: sentences[8].startMs, endMs: sentences[8].endMs });
    expect(at).toBe(cutRangeOf(TR, 2, 2).startMs);
    expect(sel().moving).toBe(false);
    expect(useEdits.getState().past).toHaveLength(1);
    useEdits.getState().undo();
    expect(order()).toEqual(all);
  });
  it("一章（好幾句）搬到後面、最前面、最後面", () => {
    pick(1, 3);
    moveSelected(piece(6));
    expect(order()).toEqual([0, 4, 5, 1, 2, 3, 6, 7, 8, 9, 10, 11]);
    moveSelected("start");
    expect(order()).toEqual([1, 2, 3, 0, 4, 5, 6, 7, 8, 9, 10, 11]);
    moveSelected("end");
    expect(order()).toEqual([0, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2, 3]);
    // 搬回原來的地方，跟沒搬過一樣
    moveSelected(piece(4));
    expect(order()).toEqual(all);
    expect(derivedOf(M).outMs).toBe(72_000);
  });
  it("點它自己、點它後面那一句的前面：不動，講一聲", () => {
    pick(3, 4);
    for (const i of [3, 4, 5]) expect(moveSelected(piece(i))).toBe(false);
    expect(info).toHaveBeenCalledTimes(3);
    expect(useEdits.getState().past).toHaveLength(0);
  });
  it("中間剪掉過的一起搬；剪掉的那句還是跟著它前面那句", () => {
    pick(4);
    deleteSelected();
    pick(3, 5);
    expect(moveSelected(piece(1))).toBe(true);
    expect(order()).toEqual([0, 3, 4, 5, 1, 2, 6, 7, 8, 9, 10, 11]);
    expect(srt().map((c) => c.text).join("")).toBe([0, 3, 5, 1, 2, 6, 7, 8, 9, 10, 11].flatMap((i) => sentences[i].wordIds).map((id) => words[id].text).join(""));
  });
  it("整段剪掉的：不能搬，講原因", () => {
    pick(4);
    deleteSelected();
    pick(4);
    expect(movingRuns()).toMatch("剪掉了");
  });
  it("一章被隔成好幾段：整章一起搬，照先後接起來，一次復原就回來", () => {
    pick(8);
    moveSelected(piece(3));
    expect(order()).toEqual([0, 1, 2, 8, 3, 4, 5, 6, 7, 9, 10, 11]);
    pick(2, 4); // 中間夾著別章的第 8 句
    expect(movingRuns()).toHaveLength(2);
    expect(moveSelected(piece(10))).toBe(true);
    expect(order()).toEqual([0, 1, 8, 5, 6, 7, 9, 2, 3, 4, 10, 11]);
    expect(derivedOf(M).outMs).toBe(72_000);
    expect(at).toBe(derivedOf(M).keeps.find((k) => k.srcStartMs <= sentences[2].startMs && k.srcEndMs > sentences[2].startMs)!.outStartMs);
    useEdits.getState().undo();
    expect(order()).toEqual([0, 1, 2, 8, 3, 4, 5, 6, 7, 9, 10, 11]);
    // 放在它自己其中一段的旁邊：另一段過來接上
    expect(moveSelected(piece(4))).toBe(false);
    expect(moveSelected(piece(5))).toBe(true);
    expect(order()).toEqual([0, 1, 8, 2, 3, 4, 5, 6, 7, 9, 10, 11]);
    pick(8, 9);
    expect(moveSelected("start")).toBe(true);
    expect(order()).toEqual([8, 9, 0, 1, 2, 3, 4, 5, 6, 7, 10, 11]);
    pick(0, 9);
    expect(moveSelected("end")).toBe(true);
    expect(order()).toEqual([10, 11, 8, 9, 0, 1, 2, 3, 4, 5, 6, 7]);
  });
  it("寫得出正在搬哪一句；復原清單的每一步都認得出是哪一句", () => {
    const said = (i: number) => sentences[i].wordIds.map((id) => words[id].text).join("");
    pick(8);
    expect(movingText()).toBe(`「${said(8)}」`);
    moveSelected("start");
    pick(4);
    deleteSelected();
    pick(4);
    restoreSelected();
    pick(1, 3);
    deleteSelected();
    const labels = useEdits.getState().past.map((p) => p.label);
    expect(labels).toEqual([`搬「${said(8)}」`, `剪掉「${said(4)}」`, `放回「${said(4)}」`, `剪掉「${said(1)}」到「${said(3)}」`]);
  });
});
