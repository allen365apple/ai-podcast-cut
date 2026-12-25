// 最後更新：2026-12-26 07:02（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：測試：分析到一半換了逐字稿
import { beforeEach, describe, expect, it, vi } from "vitest";

const claudeStructured = vi.fn();
vi.mock("../api", () => ({ api: { claudeStructured: (...a: unknown[]) => claudeStructured(...a) }, errMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)) }));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }));

import type { Transcript } from "../analysis/types";
import { useJobs } from "../store/jobs";
import { outlineOf, useOutline } from "../store/outline";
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
    useOutline.setState({ byMedia: {} });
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

  it("自己跑的那一次：沒有裝 AI 就安靜跳過", async () => {
    useSettings.setState({ claude: { installed: false } as never });
    await runOutline(M, { auto: true });
    expect(claudeStructured).not.toHaveBeenCalled();
    expect(useJobs.getState().jobs).toHaveLength(0);
  });
});
