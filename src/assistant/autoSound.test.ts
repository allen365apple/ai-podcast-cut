// 最後更新：2026-12-31 03:33（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：補上第一輪測試修正的測試
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useSound } from "../store/sound";
import { toast } from "../ui";
import type { Wait } from "./kit";
import { runLater, runTool } from "./tools";

const M = "m";
const HEARD = { floor_db: -70, voice_db: -28, steady_db: -16, spread_db: 12 };
const spec = () => useEdits.getState().sounds[M];
const past = () => useEdits.getState().past.length;

describe("AI 叫自動調整", () => {
  vi.spyOn(toast, "undo").mockImplementation(() => undefined as never);
  vi.spyOn(toast, "error").mockImplementation(() => undefined as never);
  vi.spyOn(api, "soundNoise").mockResolvedValue([]);
  const listen = vi.spyOn(api, "soundListen");
  let stop: () => void = () => {};
  const wait: Wait = { backend: "codex", heard: { n: 0 }, live: () => true, busy: () => {}, onStop: (fn) => (stop = fn), mayHear: async () => true };
  const go = () => runLater(M, "auto_sound", {}, wait);

  beforeEach(() => {
    listen.mockReset().mockResolvedValue(HEARD);
    useSound.setState({ step: null });
    useEdits.setState({ timelines: {}, sounds: {}, past: [], future: [] });
    useEdits.getState().load(M, {});
    useProject.setState({ activeMediaId: M, leveling: true, media: [{ id: M, path: "/x/a.wav", name: "a.wav", fingerprint: "", probe: { duration_ms: 10_000, channels: 1 }, analysis: "idle" }] } as never);
  });
  afterEach(() => void vi.useRealTimers());

  it("調好：一筆復原、算它做的，自己收得回來", async () => {
    const out = await go();
    expect(out).toMatchObject({ edit: true });
    expect(out.made).toHaveLength(1);
    expect(past()).toBe(1);
    expect(spec()?.comp.on).toBe(true);
    runTool(M, "undo_last", {});
    expect(spec()).toBeUndefined();
  });

  it("按停：什麼都不套，講沒調成", async () => {
    let end: (v: unknown) => void = () => {};
    listen.mockImplementation(() => new Promise((r) => (end = r as never)));
    const run = go();
    const said = expect(run).rejects.toThrow(/沒有調成/);
    await vi.waitFor(() => expect(listen).toHaveBeenCalled());
    stop();
    end(HEARD);
    await said;
    expect([past(), useSound.getState().step]).toEqual([0, null]);
  });

  it("太久：先回話，之後做完照樣套用，那一筆是使用者的（它不能自己復原）", async () => {
    vi.useFakeTimers();
    let end: (v: unknown) => void = () => {};
    listen.mockImplementation(() => new Promise((r) => (end = r as never)));
    const run = go();
    await vi.advanceTimersByTimeAsync(50_001);
    const out = await run;
    expect(out.edit).toBeUndefined();
    expect(out.text).toContain("還在調");
    end(HEARD);
    await vi.advanceTimersByTimeAsync(2000);
    expect(past()).toBe(1);
    expect(() => runTool(M, "undo_last", { scope: "own" })).toThrow(/不是你/);
  });

  it("正在調的時候再叫一次：不重複跑", async () => {
    useSound.setState({ step: 1 });
    await expect(go()).rejects.toThrow(/已經在自動調整/);
  });
});
