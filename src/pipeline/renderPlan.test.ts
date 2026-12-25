// 最後更新：2026-12-26 02:27（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：剪掉一大塊時接點自動交叉淡化 0.2 秒，總長不變
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api", () => ({ api: {}, errMessage: String }));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), undo: vi.fn() } }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { buildEdl, DEFAULT_EDL_OPTIONS, MIDPOINT_PROBE } from "../analysis/edl/build";
import { msToFrames, planOutFrames } from "../analysis/edl/joins";
import type { Transcript } from "../analysis/types";
import { useDecisions } from "../store/decisions";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { cutRanges } from "../timeline/selectionActions";
import { buildRenderPlan, type RenderOptions } from "./render";
import { edlFor } from "./rules";

const M = "m1";
const words = Array.from({ length: 60 }, (_, i) => ({ id: i, startMs: i * 1000, endMs: i * 1000 + 800, text: `第${i}句`, prob: 1 }));
const T = { words, sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs })), vad: [], durationMs: 60_000 } as unknown as Transcript;
const OPTS: RenderOptions = { format: "wav", outPath: "/o.wav", leveling: false, targetLufs: -14 };

const planOf = (over: Partial<RenderOptions> = {}) => buildRenderPlan(M, { ...OPTS, ...over })!;
const spans = (b: ReturnType<typeof planOf>) => b.plan.segs.map((s) => ({ startMs: s.src_start_ms, endMs: s.src_end_ms }));

describe("交叉淡化 0.2 秒（剪掉一大塊）", () => {
  beforeEach(() => {
    useDecisions.getState().clear(M);
    useDecisions.setState({ past: [], future: [], selectedIds: [] });
    useProject.setState({ activeMediaId: M, media: [{ id: M, name: "a.wav", path: "/a.wav", probe: { duration_ms: 60_000, audio: { channels: 2 } }, analysis: "ready" }] as never });
    useTranscript.setState({ byMedia: { [M]: T }, local: {} });
  });

  it("兩邊各往剪掉的那一段多拿 0.1 秒，再重疊 0.2 秒", () => {
    cutRanges(M, [{ startMs: 10_100, endMs: 15_101 }]);
    const b = planOf();
    // 其他接點是同一段裡的響度單元邊界（seam），不淡
    const at = b.plan.joins.findIndex((j) => j.kind !== "seam");
    expect(b.plan.joins.filter((j) => j.kind !== "seam")).toEqual([{ kind: "crossfade", ms: 200 }]);
    expect(b.plan.segs[at].src_end_ms).toBeCloseTo(10_200, 1);
    expect(b.plan.segs[at + 1].src_start_ms).toBeCloseTo(15_001, 1);
  });

  it("成品長度跟直接對接一樣，字幕與章節的時間不會漂（逐 frame）", () => {
    let s = 7;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 40; round++) {
      useDecisions.getState().clear(M);
      const cuts: { startMs: number; endMs: number }[] = [];
      for (let at = 500 + r() * 3000; at < 55_000; ) {
        const len = r() < 0.3 ? 150 + r() * 400 : 800 + r() * 4000;
        cuts.push({ startMs: at, endMs: Math.min(59_000, at + len) });
        at += len + 220 + r() * 5000;
      }
      cutRanges(M, cuts);
      const b = planOf();
      expect(b.plan.joins.some((j) => j.ms === 200)).toBe(true);
      expect(planOutFrames(spans(b), b.plan.joins)).toBe(msToFrames(b.edl.stats.outMs));
      // 只有短的那幾刀會重疊；長的一刀都不吃掉保留的內容
      const kept = b.edl.keeps.reduce((n, k) => n + msToFrames(k.srcEndMs) - msToFrames(k.srcStartMs), 0);
      const short = b.edl.joins.filter((j) => !j.handleMs).reduce((n, j) => n + msToFrames(j.ms), 0);
      expect(msToFrames(b.edl.stats.outMs)).toBe(kept - short);
      // 段落仍然遞增、不重疊：輸出端走單趟串流
      for (let i = 1; i < b.plan.segs.length; i++) expect(msToFrames(b.plan.segs[i].src_start_ms)).toBeGreaterThanOrEqual(msToFrames(b.plan.segs[i - 1].src_end_ms));
    }
  });

  it("只拿掉一兩個字：照舊用短的，不讓那個字又冒出來", () => {
    cutRanges(M, [{ startMs: 10_000, endMs: 10_500 }]);
    expect(edlFor(M)!.joins[0].handleMs).toBeUndefined();
    expect(planOf().plan.joins[0].ms).toBeLessThanOrEqual(DEFAULT_EDL_OPTIONS.fade.maxXfMs);
  });

  it("留下來的那一段很短：淡化跟著縮，不會吃過頭", () => {
    cutRanges(M, [{ startMs: 10_000, endMs: 12_000 }, { startMs: 12_210, endMs: 14_000 }]);
    const b = planOf();
    for (const j of b.plan.joins) expect(j.ms).toBeLessThanOrEqual((210 / 3) * 2 + 0.1);
    expect(planOutFrames(spans(b), b.plan.joins)).toBe(msToFrames(b.edl.stats.outMs));
  });

  it("只輸出一段：範圍外的接點不影響長度", () => {
    cutRanges(M, [{ startMs: 10_100, endMs: 15_100 }, { startMs: 30_100, endMs: 35_100 }]);
    const b = planOf({ rangeMs: { startMs: 5_000, endMs: 20_000 } });
    expect(b.plan.joins.map((j) => j.ms)).toEqual([200]);
    expect(planOutFrames(spans(b), b.plan.joins)).toBe(msToFrames(10_000));
  });

  it("貼上造成的跳躍不是剪掉一塊，沒有東西可以借", () => {
    const edl = buildEdl({ words: [], sentences: [], vad: [], durationMs: 60_000, pastes: [{ id: "p", srcStartMs: 40_000, srcEndMs: 42_000, atMs: 10_000 }] }, [], {}, DEFAULT_EDL_OPTIONS, MIDPOINT_PROBE);
    expect(edl.joins.length).toBeGreaterThan(0);
    expect(edl.joins.every((j) => !j.handleMs)).toBe(true);
  });
});
