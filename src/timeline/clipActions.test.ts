// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸改成片段：新增座標換算、波形、繪製與片段動作
// 時間軸片段的動作：切開、選取、剪掉、修剪邊緣。跑真的 EDL，不用假資料。
import { beforeEach, describe, expect, it } from "vitest";
import type { Transcript } from "../analysis/types";
import { setPlayer } from "../preview/playerRef";
import { useDecisions } from "../store/decisions";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { clipRanges, pickClips, type Edge } from "./axis";
import { cutClips, cutToEditPoint, keepOnlyClips, liveAxis, selectAllClips, selectClipAt, stepEditPoint, trimEdge } from "./clipActions";
import { cutRanges, cutsOf } from "./selectionActions";
import { bladeAt } from "./trimActions";

const M = "m";
const DUR = 60_000;
/** 每 500 毫秒一個字，字長 400。 */
const words = Array.from({ length: DUR / 500 }, (_, i) => ({ id: i, startMs: i * 500, endMs: i * 500 + 400, text: "字", prob: 1 }));
const transcript = {
  words,
  sentences: Array.from({ length: words.length / 10 }, (_, i) => ({ id: i, wordIds: words.slice(i * 10, i * 10 + 10).map((w) => w.id), startMs: i * 5000, endMs: i * 5000 + 4900, endsWithQuestion: false })),
  vad: [],
  durationMs: DUR,
  language: "zh",
  model: "",
} as unknown as Transcript;

const clips = () => liveAxis(M).keeps.map((k) => [k.srcStartMs, k.srcEndMs]);
const length = () => liveAxis(M).durMs;
const at = (ms: number) => usePlayback.setState({ currentMs: ms });
const blade = (...ms: number[]) => ms.forEach((x) => expect(bladeAt(x)).toBe(true));
const pick = (...i: number[]) => useTimeline.getState().setClips(clipRanges(liveAxis(M), i));
const trim = (e: Edge, ms: number) => trimEdge(liveAxis(M), e, ms);
/** 畫面上的時間要一段接一段，不能有洞也不能疊。 */
const packed = () => liveAxis(M).keeps.every((k, i, a) => k.outStartMs === (i ? a[i - 1].outEndMs : 0));

beforeEach(() => {
  useDecisions.getState().clear(M);
  useDecisions.setState({ past: [], future: [], selectedIds: [] });
  useProject.setState({ activeMediaId: M, media: [{ id: M, name: "a.wav", path: "/a.wav", probe: { duration_ms: DUR }, analysis: "ready" }] as never });
  useTranscript.getState().setTranscript(M, transcript);
  useTimeline.setState({ selection: null, clips: [] });
});

describe("切開、選取、剪掉", () => {
  it("切兩刀變三段；選中間那段剪掉，後面自動接上，復原一次就回來", () => {
    blade(10_200, 20_200);
    expect(clips()).toEqual([[0, 10_200], [10_200, 20_200], [20_200, DUR]]);
    expect(selectClipAt(15_000)).toBe(true);
    expect(cutClips()).toBe(true);
    expect(clips()).toEqual([[0, 10_200], [20_200, DUR]]);
    expect(length()).toBe(50_000);
    expect(packed()).toBe(true);
    expect(useTimeline.getState().clips).toEqual([]);
    useDecisions.getState().undo();
    expect(clips()).toHaveLength(3);
  });

  it("切在字的邊上也剪得乾淨，不會留下碎片", () => {
    blade(10_000, 20_400);
    pick(1);
    cutClips();
    expect(clips()).toHaveLength(2);
    expect(clips().every(([a, b]) => b - a > 1000)).toBe(true);
    // 正好在字的邊上會連旁邊的停頓多剪一點點（40 + 60 毫秒，跟剪字一樣）
    expect(length()).toBe(DUR - 10_400 - 100);
  });

  it("一段一段剪：跟旁邊那一刀併起來，中間不會留縫", () => {
    blade(10_000, 20_000, 30_000);
    pick(1);
    cutClips();
    pick(1);
    cutClips();
    expect(clips()).toHaveLength(2);
    expect(cutsOf(M).map((c) => [c.startMs, c.endMs])).toEqual([[10_000, 30_000]]);
  });

  it("跳著選幾段一起剪，一次復原", () => {
    blade(10_200, 20_200, 30_200, 40_200);
    pick(1, 3);
    cutClips();
    expect(clips()).toEqual([[0, 10_200], [20_200, 30_200], [40_200, DUR]]);
    useDecisions.getState().undo();
    expect(clips()).toHaveLength(5);
  });

  it("剪掉第一段與最後一段", () => {
    blade(10_200, 50_200);
    pick(0, 2);
    cutClips();
    expect(clips()).toEqual([[10_200, 50_200]]);
  });

  it("只留下選的片段", () => {
    blade(10_200, 20_200, 30_200);
    pick(1);
    expect(keepOnlyClips()).toBe(3);
    expect(clips()).toEqual([[10_200, 20_200]]);
    pick(0);
    expect(keepOnlyClips()).toBe(0);
  });

  it("剪字剪出來的接點兩邊也是片段", () => {
    cutRanges(M, [{ startMs: 20_000, endMs: 30_000 }]);
    expect(clips()).toHaveLength(2);
    selectAllClips();
    expect(pickClips(liveAxis(M), useTimeline.getState().clips)).toEqual([0, 1]);
    expect(selectClipAt(5000)).toBe(true);
    cutClips();
    expect(clips()).toHaveLength(1);
    expect(clips()[0][0]).toBeGreaterThan(29_800);
  });
});

describe("修剪邊緣", () => {
  it("切開的地方往內拉：多剪一點，另一段不動，後面跟上", () => {
    blade(20_200);
    expect(trim({ clip: 0, side: "tail" }, 15_200)).toBe(true);
    expect(clips()).toEqual([[0, 15_200], [20_200, DUR]]);
    expect(packed()).toBe(true);
  });

  it("再往外拉回去：剪掉的放回來，只有一筆復原", () => {
    blade(20_200);
    trim({ clip: 0, side: "tail" }, 15_200);
    const n = useDecisions.getState().past.length;
    trim({ clip: 0, side: "tail" }, 18_200);
    expect(clips()).toEqual([[0, 18_200], [20_200, DUR]]);
    expect(useDecisions.getState().past).toHaveLength(n + 1);
    trim({ clip: 0, side: "tail" }, 99_999);
    expect(length()).toBe(DUR);
  });

  it("剪掉一段之後從後面那段的開頭拉", () => {
    cutRanges(M, [{ startMs: 20_200, endMs: 30_200 }]);
    trim({ clip: 1, side: "head" }, 25_200);
    expect(clips()).toEqual([[0, 20_200], [25_200, DUR]]);
    trim({ clip: 1, side: "head" }, 35_200);
    expect(clips()).toEqual([[0, 20_200], [35_200, DUR]]);
  });

  it("第一段的開頭與最後一段的結尾", () => {
    trim({ clip: 0, side: "head" }, 3200);
    trim({ clip: 0, side: "tail" }, 50_200);
    expect(clips()).toEqual([[3200, 50_200]]);
    trim({ clip: 0, side: "head" }, -500);
    trim({ clip: 0, side: "tail" }, 99_999);
    expect(clips()).toEqual([[0, DUR]]);
  });

  it("沒有真的移動就不多一筆復原", () => {
    blade(20_200);
    const n = useDecisions.getState().past.length;
    expect(trim({ clip: 0, side: "tail" }, 20_200)).toBe(false);
    expect(useDecisions.getState().past).toHaveLength(n);
  });
});

describe("剪到上一刀 / 下一刀", () => {
  it("沒有切過就到頭尾", () => {
    at(5200);
    expect(cutToEditPoint("before")).toBe(true);
    at(50_200);
    expect(cutToEditPoint("after")).toBe(true);
    expect(clips()).toEqual([[5200, 50_200]]);
  });

  it("切過的只剪到那一刀，其他段不動", () => {
    blade(10_200, 40_200);
    at(20_200);
    cutToEditPoint("before");
    expect(clips()).toEqual([[0, 10_200], [20_200, 40_200], [40_200, DUR]]);
    at(30_200);
    cutToEditPoint("after");
    expect(clips()).toEqual([[0, 10_200], [20_200, 30_200], [40_200, DUR]]);
  });

  it("播放線就在那一刀上：沒有東西可以剪", () => {
    blade(10_200);
    at(10_200);
    expect(cutToEditPoint("before")).toBe(false);
    expect(useDecisions.getState().past).toHaveLength(1);
  });

  it("↑ ↓ 跳到上一個 / 下一個接點，沒有了就到頭尾", () => {
    const el = { currentTime: 20, duration: 60, paused: true, src: "x" };
    setPlayer(el as unknown as HTMLAudioElement);
    blade(10_200, 40_200);
    at(20_000);
    stepEditPoint(1);
    expect(el.currentTime).toBeCloseTo(40.2, 3);
    stepEditPoint(-1);
    expect(el.currentTime).toBeCloseTo(10.2, 3);
    at(5000);
    stepEditPoint(-1);
    expect(el.currentTime).toBe(0);
    setPlayer(null);
  });
});
