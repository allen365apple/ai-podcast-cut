// 最後更新：2026-12-28 21:14（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：還沒塗過顏色的，分析完自動照章節切開上色
import { beforeEach, describe, expect, it, vi } from "vitest";

const claudeStructured = vi.fn();
vi.mock("../api", () => ({ api: { claudeStructured: (...a: unknown[]) => claudeStructured(...a) }, errMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)) }));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }));

import type { Transcript } from "../analysis/types";
import { useEdits } from "../store/edits";
import { useJobs } from "../store/jobs";
import { freeOutlineOf, outlineOf, useOutline } from "../store/outline";
import { useSettings } from "../store/settings";
import { useTranscript } from "../store/transcript";
import { runOutline } from "./outline";

const M = "m1";
const tr = (n: number) => {
  const words = Array.from({ length: n }, (_, i) => ({ id: i, startMs: i * 1000, endMs: i * 1000 + 800, text: "字", prob: 1 }));
  return { words, sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs })), durationMs: n * 1000 } as unknown as Transcript;
};
const answer = { parts: [{ title: "前", summary: "", from: 0, points: [] }, { title: "後", summary: "", from: 3, points: [] }] };
const last = () => useJobs.getState().jobs.slice(-1)[0];

describe("runOutline", () => {
  beforeEach(() => {
    claudeStructured.mockReset();
    useJobs.setState({ jobs: [] });
    useOutline.setState({ byMedia: {}, free: {} });
    useEdits.getState().load(M, {});
    useTranscript.setState({ byMedia: { [M]: tr(6) } });
    useSettings.setState({ claude: null, codex: null });
  });

  it("分好就存起來；同時按兩次只問一次", async () => {
    claudeStructured.mockResolvedValue(answer);
    await Promise.all([runOutline(M), runOutline(M)]);
    expect(claudeStructured).toHaveBeenCalledTimes(1);
    expect(outlineOf(M)?.parts.map((p) => p.title)).toEqual(["前", "後"]);
    expect(last().status).toBe("done");
  });

  it("失敗不自動重試，再按一次才會再問；原本的章節留著", async () => {
    claudeStructured.mockResolvedValueOnce(answer).mockRejectedValueOnce(new Error("逾時")).mockResolvedValueOnce({ parts: [] });
    await runOutline(M);
    await runOutline(M);
    expect(last()).toMatchObject({ status: "error", error: "逾時" });
    await runOutline(M);
    expect(last().status).toBe("error");
    expect(claudeStructured).toHaveBeenCalledTimes(3);
    expect(outlineOf(M)?.parts).toHaveLength(2);
  });

  it("等的時候取消、或逐字稿被換掉：回來的那份不用", async () => {
    let done!: (v: unknown) => void;
    claudeStructured.mockImplementation(() => new Promise((r) => (done = r)));
    const a = runOutline(M);
    useJobs.getState().cancel(last().id);
    done(answer);
    await a;
    expect(outlineOf(M)).toBeNull();
    expect(last().status).toBe("canceled");

    expect(claudeStructured).toHaveBeenCalledTimes(1);
  });

  it("等的時候逐字稿被換掉：舊的那份不用，接著讀新的，中間再按也不會多問", async () => {
    const done: ((v: unknown) => void)[] = [];
    claudeStructured.mockImplementation(() => new Promise((r) => done.push(r)));
    const a = runOutline(M, { auto: true });
    useTranscript.setState({ byMedia: { [M]: tr(9) } });
    done[0](answer);
    await vi.waitFor(() => expect(claudeStructured).toHaveBeenCalledTimes(2));
    expect(useOutline.getState().byMedia[M]).toBeUndefined();
    await runOutline(M);
    expect(claudeStructured).toHaveBeenCalledTimes(2);
    done[1]({ parts: [{ title: "新", summary: "", from: 0, points: [] }] });
    await a;
    expect(outlineOf(M)?.parts.map((p) => p.title)).toEqual(["新"]);
    expect(useJobs.getState().jobs.map((j) => j.status)).toEqual(["canceled", "done"]);
  });

  it("自己跑的那一次：同一份逐字稿已經分過就不再問", async () => {
    claudeStructured.mockResolvedValue(answer);
    await runOutline(M, { auto: true });
    await runOutline(M, { auto: true });
    expect(claudeStructured).toHaveBeenCalledTimes(1);
  });

  it("塗了顏色再照顏色分：原本 AI 自己分的那份留在旁邊", async () => {
    claudeStructured.mockResolvedValueOnce(answer).mockResolvedValueOnce({ parts: [{ title: "照顏色", summary: "", from: 0, points: [] }] });
    await runOutline(M);
    useEdits.getState().load(M, { sections: [{ id: "a", startMs: 0, endMs: 2000, color: 1, title: "" }] });
    await runOutline(M);
    expect(claudeStructured.mock.calls[1][0]).toContain("已經把下面這幾段定好了");
    expect(outlineOf(M)).toMatchObject({ basis: "0-1", parts: [{ title: "照顏色" }] });
    expect(freeOutlineOf(M)?.parts.map((p) => p.title)).toEqual(["前", "後"]);
  });

  it("塗了顏色也可以請 AI 不看顏色自己分：另外存，照顏色的那份不動", async () => {
    useEdits.getState().load(M, { sections: [{ id: "a", startMs: 0, endMs: 2000, color: 1, title: "" }] });
    claudeStructured.mockResolvedValueOnce({ parts: [{ title: "照顏色", summary: "", from: 0, points: [] }] }).mockResolvedValueOnce(answer);
    await runOutline(M);
    await runOutline(M, { free: true });
    expect(claudeStructured.mock.calls[1][0]).not.toContain("已經把下面這幾段定好了");
    expect(outlineOf(M)?.parts.map((p) => p.title)).toEqual(["照顏色"]);
    expect(freeOutlineOf(M)).toMatchObject({ parts: [{ title: "前" }, { title: "後" }] });
    expect(freeOutlineOf(M)?.basis).toBeUndefined();
  });

  it("還沒塗過顏色：分好就照章節切開、上色；塗過的不動", async () => {
    claudeStructured.mockResolvedValue(answer);
    await runOutline(M);
    const made = useEdits.getState().sections[M];
    expect(made.map((s) => [s.startMs, s.endMs])).toEqual([
      [0, 2900],
      [2900, 6000],
    ]);
    expect(made[0].color).not.toBe(made[1].color);
    expect(useEdits.getState().timelines[M].tracks[0].clips).toHaveLength(2);
    expect(outlineOf(M)?.basis).toBe("0-2,3-5");
    // 再分析一次是照顏色補名字，邊界和片段都不會再變
    await runOutline(M);
    expect(useEdits.getState().sections[M]).toBe(made);
    expect(useEdits.getState().timelines[M].tracks[0].clips).toHaveLength(2);
  });

  it("不看顏色自己分的那一次，不會動到時間軸", async () => {
    const mine = [{ id: "a", startMs: 0, endMs: 2000, color: 1, title: "" }];
    useEdits.getState().load(M, { sections: mine });
    claudeStructured.mockResolvedValue(answer);
    await runOutline(M, { free: true });
    expect(useEdits.getState().sections[M]).toBe(mine);
    expect(useEdits.getState().timelines[M]).toBeUndefined();
  });

  it("自己跑的那一次：沒有裝 AI 就安靜跳過", async () => {
    useSettings.setState({ claude: { installed: false } as never });
    await runOutline(M, { auto: true });
    expect(claudeStructured).not.toHaveBeenCalled();
    expect(useJobs.getState().jobs).toHaveLength(0);
  });
});
