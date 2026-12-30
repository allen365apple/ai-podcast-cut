// 最後更新：2026-12-31 03:33（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：補上第一輪測試修正的測試
import { beforeEach, describe, expect, it, vi } from "vitest";

const render = vi.fn();
const aiHear = vi.fn();
const cancel = vi.fn(async (..._a: unknown[]) => {});
const structured = vi.fn();
const setTools = vi.fn(async (..._a: unknown[]) => 0);
const kept = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), clear: () => kept.clear() });
vi.mock("../api", () => ({
  api: {
    appPaths: async () => ({ cache_dir: "/tmp/c" }),
    aiHear: (...a: unknown[]) => aiHear(...a),
    renderCancel: (...a: unknown[]) => cancel(...a),
    claudeStructured: (...a: unknown[]) => structured(...a),
    claudeSend: vi.fn(async () => {}),
    claudeCancel: vi.fn(async () => {}),
    mcpToolResult: vi.fn(async () => true),
    mcpSetTools: (...a: unknown[]) => setTools(...a),
  },
  errMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
vi.mock("../pipeline/render", () => ({ runRender: (...a: unknown[]) => render(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("../engine/player", () => ({ heardMs: () => 30_000, seek: vi.fn(), seekSrc: vi.fn(), pause: vi.fn(), playRange: vi.fn() }));

import type { Transcript } from "../analysis/types";
import { installChat, useChat } from "../store/chat";
import { useEdits } from "../store/edits";
import { useHear } from "../store/hear";
import { useProject } from "../store/project";
import { DEFAULT_SETTINGS, useSettings } from "../store/settings";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { derivedOf, timelineOf } from "../tracks/current";
import { hearerOf, hearSpan, joinsIn, levelNote, linesIn, overlap } from "./hear";
import { runTool, toolsFor } from "./tools";

const M = "m1";
const TEXT = "春天早上我們一起去山上看花聽鳥唱歌喝茶";
const tr = (): Transcript => {
  const words = Array.from({ length: 300 }, (_, i) => ({ id: i, segId: 0, startMs: i * 1000, endMs: i * 1000 + 800, text: TEXT[i % TEXT.length], norm: TEXT[i % TEXT.length], prob: 1 }));
  return { words, segments: [], vad: [], language: "zh", model: "", sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs, endsWithQuestion: false })), durationMs: 300_000 };
};
const use = (s: Record<string, unknown>) => useSettings.setState({ s: { ...DEFAULT_SETTINGS, ...s } as never, models: {} as never });
const chat = () => useChat.getState();
const steps = () => chat().threads[M].messages.flatMap((m) => m.parts.filter((p) => p.kind === "step"));
const REPLY = { heard: true, words: "春天早上我們一起去山上看花聽鳥", answer: "接得很順", spots: [{ sec: 5, what: "有一點喀聲" }] };
const ask = (calls: object[], n = 1) => {
  for (let i = 0; i < n; i++) structured.mockResolvedValueOnce({ reply: "", calls });
  structured.mockResolvedValueOnce({ reply: "好了", calls: [] });
  chat().send(M, "聽一下");
};
const listen = (args: object) => ({ tool: "listen", args: JSON.stringify(args) });
const idle = () => vi.waitFor(() => expect(chat().running).toBeNull());
/** 第幾輪的提示裡，AI 看到的工具結果。 */
const told = (n: number) => structured.mock.calls[n][0] as string;

describe("AI 聽一段", () => {
  beforeEach(() => {
    kept.clear();
    for (const f of [render, aiHear, cancel, structured]) f.mockReset();
    render.mockResolvedValue({ ok: true });
    aiHear.mockResolvedValue({ reply: REPLY, joins: [], levels: [] });
    useHear.setState({ ok: {}, asking: null });
    useChat.setState({ threads: {}, running: null, queue: {}, quotes: {}, doing: null });
    useEdits.setState({ past: [], future: [] });
    useEdits.getState().load(M, {});
    useEdits.getState().clear(M);
    useTimeline.getState().clearSelection();
    useTranscript.setState({ byMedia: { [M]: tr() } });
    useProject.setState({ activeMediaId: M, media: [{ id: M, path: "/x/a.wav", name: "a.wav", fingerprint: "", probe: null, analysis: "idle" }] } as never);
    use({ agent_backend: "codex", codex_model: "gpt-6.3-astra" });
    installChat();
  });

  it("只有聽得到的那幾個模型有「聽」這個工具；Claude 登記的清單裡沒有", () => {
    const has = (b: string) => toolsFor(M, b).some((x) => x.name === "listen");
    expect([has("codex"), has("claude"), has("anthropic")]).toEqual([true, false, false]);
    use({ agent_backend: "antigravity", gemini_model: "gemini-4-neon-low" });
    expect(hearerOf("antigravity")?.model).toMatch(/^gemini-4-neon-(medium|high)$/);
    expect((setTools.mock.calls[0][0] as { name: string }[]).some((x) => x.name === "listen")).toBe(false);
  });

  it("要聽哪一段：照時間、句子前後多一點、對準剪過的地方、選取、播放頭", () => {
    expect(hearSpan(M, { start: "1:30", end: "1:59" })).toEqual({ startMs: 90_000, endMs: 119_000 });
    const s = hearSpan(M, { from: 21, to: 23 });
    expect(s.startMs).toBeLessThan(19_000);
    expect(s.endMs).toBeGreaterThan(23_800);
    expect(hearSpan(M, {})).toEqual({ startMs: 25_000, endMs: 35_000 });
    expect(hearSpan(M, { around: "0:02" })).toEqual({ startMs: 0, endMs: 7000 });
    runTool(M, "cut_time", { start: "1:00", end: "1:10" });
    expect(joinsIn(timelineOf(M), { startMs: 0, endMs: 200_000 })).toEqual([60_000]);
    expect(hearSpan(M, { around: "1:02" })).toEqual({ startMs: 55_000, endMs: 65_000 });
    useTimeline.getState().setRange({ startMs: 5000, endMs: 9000 });
    expect(hearSpan(M, {})).toEqual({ startMs: 5000, endMs: 9000 });
    expect(() => hearSpan(M, { start: "0:00", end: "4:00" })).toThrow(/一次最多聽/);
    expect(() => hearSpan(M, { start: "0:01", end: "0:01.5" })).toThrow(/太短/);
  });

  it("每一句的音量：剪掉的不算、複製的各算一次；只講差比較多的，數字直接能用", () => {
    runTool(M, "cut_time", { start: "0:01", end: "0:02" });
    runTool(M, "copy_part", { from: 6, to: 6, at: "start" });
    const all = linesIn(tr(), derivedOf(M), { startMs: 0, endMs: 6000 });
    expect(all.map((x) => x.i)).toEqual([5, 0, 2, 3, 4, 5]);
    expect(all[2].sec[0]).toBeCloseTo(2, 1);
    const L = [0, 1, 2, 3, 4].map((i) => ({ i }));
    expect(levelNote(L, [-20, -34, -20.5, -19, null])).toContain("第 2 句：比較小聲，change_db +14.0");
    expect(levelNote(L, [-20, -34, -20.5, -19, null])).not.toContain("第 3 句");
    expect(levelNote(L, [-20, -21, -20.5, -19, -20])).toContain("都差不多");
    expect(levelNote(L, [-20, null, null, null, null])).toBe("");
  });

  it("跟逐字稿對不對得上", () => {
    expect(overlap("春天早上我們一起去山上看花", TEXT)).toBe(1);
    expect(overlap("完全無關係的別種東西被寫在這邊", TEXT)).toBeLessThan(0.25);
    expect(overlap("短", TEXT)).toBeNull();
  });

  it("第一次先問；按可以才做聲音、才傳，只傳那一段；之後不再問", async () => {
    runTool(M, "cut_time", { start: "1:35", end: "1:40" });
    aiHear.mockResolvedValue({ reply: REPLY, joins: [{ sec: 5, gap_ms: 320, before_db: -20, after_db: -14 }], levels: [] });
    ask([listen({ start: "1:30", end: "1:59", question: "順不順" })]);
    await vi.waitFor(() => expect(useHear.getState().asking).toBe("codex"));
    expect(render).not.toHaveBeenCalled();
    expect(aiHear).not.toHaveBeenCalled();
    useHear.getState().answer(true);
    await idle();
    expect(render.mock.calls[0][1]).toMatchObject({ format: "mp3", preview: true, rangeMs: { startMs: 90_000, endMs: 119_000 } });
    const [, backend, model, path, prompt, , joins] = aiHear.mock.calls[0];
    expect([backend, model, joins]).toEqual(["codex", "gpt-6.3-astra", [5]]);
    expect(path).toMatch(/^\/tmp\/c\/hear\/[\w-]+\.mp3$/);
    expect(prompt).toContain("順不順");
    expect(told(1)).toContain("接得很順");
    expect(told(1)).toContain("有一點喀聲");
    expect(told(1)).toContain("停頓 0.32 秒，後面比前面大 6.0 dB");
    expect(steps()).toMatchObject([{ ok: true, ear: true }]);
    ask([listen({ start: "0:10", end: "0:20" })]);
    await idle();
    expect(useHear.getState().asking).toBeNull();
    expect(aiHear).toHaveBeenCalledTimes(2);
  });

  it("按不要：什麼都不傳，這一次回答不再問", async () => {
    ask([listen({ start: "0:10", end: "0:20" }), listen({ start: "0:20", end: "0:30" })]);
    await vi.waitFor(() => expect(useHear.getState().asking).toBe("codex"));
    useHear.getState().answer(false);
    await idle();
    expect(render).not.toHaveBeenCalled();
    expect(aiHear).not.toHaveBeenCalled();
    expect(told(1)).toContain("沒有同意");
    expect(useHear.getState().ok).toEqual({});
  });

  it("等同意時按停：詢問收掉、什麼都不傳", async () => {
    ask([listen({ start: "0:10", end: "0:20" })]);
    await vi.waitFor(() => expect(useHear.getState().asking).toBe("codex"));
    chat().stop();
    expect(useHear.getState().asking).toBeNull();
    await new Promise((r) => setTimeout(r, 5));
    expect(render).not.toHaveBeenCalled();
    expect(chat().running).toBeNull();
    expect(steps()).toEqual([]);
  });

  it("聽到一半按停：取消那一次，對話不多一行", async () => {
    useHear.setState({ ok: { codex: true } });
    let end: (v: unknown) => void = () => {};
    aiHear.mockImplementation(() => new Promise((r) => (end = r)));
    ask([listen({ start: "0:10", end: "0:20" })]);
    await vi.waitFor(() => expect(aiHear).toHaveBeenCalled());
    expect(chat().doing).toContain("0:10");
    chat().stop();
    expect(cancel).toHaveBeenCalledWith(aiHear.mock.calls[0][0]);
    expect(chat().doing).toBeNull();
    end({ reply: REPLY, joins: [], levels: [] });
    await new Promise((r) => setTimeout(r, 5));
    expect(steps()).toEqual([]);
  });

  it("說沒聽到：再試一次；還是沒有就照實說。內容對不上：標明不可靠", async () => {
    useHear.setState({ ok: { codex: true } });
    aiHear.mockResolvedValue({ reply: { ...REPLY, heard: false }, joins: [], levels: [] });
    ask([listen({ start: "0:10", end: "0:20" })]);
    await idle();
    expect(aiHear).toHaveBeenCalledTimes(2);
    expect(told(1)).toContain("沒聽成");
    expect(steps()).toMatchObject([{ ok: false }]);
    aiHear.mockResolvedValue({ reply: { ...REPLY, words: "完全無關係的別種東西被寫在這邊" }, joins: [], levels: [] });
    ask([listen({ start: "0:10", end: "0:30" })]);
    await idle();
    expect(told(3)).toContain("不可靠");
  });

  it("一次回答最多四段；聽的時候使用者自己剪的，不算 AI 做的", async () => {
    useHear.setState({ ok: { codex: true } });
    aiHear.mockImplementation(async () => {
      if (aiHear.mock.calls.length === 1) useEdits.getState().addMarker(M, 1000, "我自己下的");
      return { reply: REPLY, joins: [], levels: [] };
    });
    ask([1, 2, 3, 4, 5].map((i) => listen({ start: `0:${i}0`, end: `0:${i}5` })));
    await idle();
    expect(aiHear).toHaveBeenCalledTimes(4);
    expect(told(1)).toContain("最多聽 4 段");
    expect(() => runTool(M, "undo_last", { scope: "own" })).toThrow(/不是你/);
    expect(derivedOf(M).outMs).toBe(300_000);
  });

  it("設定關掉之後，下一次又會先問", async () => {
    useHear.getState().allow("codex", true);
    expect(await useHear.getState().ask("codex")).toBe(true);
    useHear.getState().allow("codex", false);
    void useHear.getState().ask("codex");
    expect(useHear.getState().asking).toBe("codex");
  });
});
