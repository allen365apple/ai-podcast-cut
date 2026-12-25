// 最後更新：2026-12-26 00:49（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：接順的流程測試
import { beforeEach, describe, expect, it, vi } from "vitest";

const claudeStructured = vi.fn();
vi.mock("../api", () => ({ api: { claudeStructured: (...a: unknown[]) => claudeStructured(...a) }, errMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)) }));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), undo: vi.fn() } }));

import { coverage } from "../analysis/cuts";
import { cutRangeOf, restoreRangeOf, spanOf } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { useDecisions } from "../store/decisions";
import { useJobs } from "../store/jobs";
import { useOutline } from "../store/outline";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { cutRanges, cutsOf, restoreRange, revertJoin } from "../timeline/selectionActions";
import { runJoin } from "./join";

const M = "m1";
const words = Array.from({ length: 60 }, (_, i) => ({ id: i, startMs: i * 10_000, endMs: i * 10_000 + 8000, text: `第${i}句`, prob: 1 }));
const T = { words, sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs })), durationMs: 600_000 } as unknown as Transcript;
const ranges = () => cutsOf(M).map(({ startMs, endMs }) => ({ startMs, endMs }));
const base = cutRangeOf(T, 20, 29);
const moved = cutRangeOf(T, 19, 27);

describe("runJoin", () => {
  beforeEach(() => {
    claudeStructured.mockReset();
    useDecisions.getState().clear(M);
    useDecisions.setState({ past: [], future: [], selectedIds: [] });
    useJobs.setState({ jobs: [] });
    useOutline.setState({ byMedia: {}, joining: new Set() });
    useProject.setState({ activeMediaId: M, media: [{ id: M, name: "a.wav", path: "/a.wav", probe: { duration_ms: 600_000 }, analysis: "ready" }] as never });
    useTranscript.setState({ byMedia: { [M]: T } });
    cutRanges(M, [base]);
  });

  it("套用成一筆復原；章節仍然算刪掉，按一下回到原本的範圍", async () => {
    claudeStructured.mockResolvedValue({ lastKeep: 18, firstResume: 28, reason: "話講完了" });
    const n = useDecisions.getState().past.length;
    await runJoin(M, cutsOf(M)[0].id);
    expect(ranges()).toEqual([moved]);
    expect(useDecisions.getState().past.length).toBe(n + 1);
    expect(coverage(cutsOf(M), spanOf(T, 20, 29), true)).toBe(1);
    // 為了接順多剪的那一句不算刪掉的章節
    expect(coverage(cutsOf(M), spanOf(T, 10, 19), true)).toBe(0);
    revertJoin(M, cutsOf(M)[0]);
    expect(ranges()).toEqual([base]);
    useDecisions.getState().undo();
    useDecisions.getState().undo();
    expect(ranges()).toEqual([base]);
  });

  it("接順之後把章節放回來：多剪的那一句跟著回來", async () => {
    claudeStructured.mockResolvedValue({ lastKeep: 18, firstResume: 28, reason: "" });
    await runJoin(M, cutsOf(M)[0].id);
    restoreRange(M, restoreRangeOf(T, 20, 29));
    // 只剩兩側不到一秒的停頓，沒有任何一句還剪著
    for (let i = 0; i < 60; i++) expect(coverage(cutsOf(M), spanOf(T, i, i))).toBe(0);
  });

  it("原本就順、答案不合理、或等的時候這一段被改掉：都不動", async () => {
    claudeStructured.mockResolvedValueOnce({ lastKeep: 19, firstResume: 30, reason: "" }).mockResolvedValueOnce({ lastKeep: 2, firstResume: 55, reason: "" });
    await runJoin(M, cutsOf(M)[0].id);
    await runJoin(M, cutsOf(M)[0].id);
    expect(ranges()).toEqual([base]);

    claudeStructured.mockImplementationOnce(async () => {
      useDecisions.getState().undo();
      return { lastKeep: 18, firstResume: 28, reason: "" };
    });
    await runJoin(M, cutsOf(M)[0].id);
    expect(ranges()).toEqual([]);
    expect(useOutline.getState().joining.size).toBe(0);
  });
});
