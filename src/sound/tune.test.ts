// 最後更新：2026-12-29 17:26（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：自動調整的步驟、取消
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { toast } from "../ui";
import { START } from "./spec";
import { useSound } from "../store/sound";
import { autoSound, stopAuto } from "./tune";

const M = "m";
const spec = () => useEdits.getState().sounds[M];

describe("自動調整", () => {
  const undo = vi.spyOn(toast, "undo").mockImplementation(() => undefined as never);
  vi.spyOn(api, "soundListen").mockResolvedValue({ floor_db: -70, voice_db: -28, steady_db: -16, spread_db: 12 });

  beforeEach(() => {
    undo.mockClear();
    useEdits.setState({ timelines: {}, sounds: {}, past: [], future: [] });
    useProject.setState({ activeMediaId: M, leveling: true });
  });

  it("逐段平衡關著的會先打開；給一顆復原，按了設定和逐段平衡都回到原本", async () => {
    useProject.setState({ leveling: false });
    await autoSound();
    expect(useProject.getState().leveling).toBe(true);
    expect(spec()?.comp.on).toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
    undo.mock.calls[0][1]();
    expect(spec()).toBeUndefined();
    expect(useProject.getState().leveling).toBe(false);
  });

  it("聽不到人聲就不調，逐段平衡也放回原本關著的樣子", async () => {
    useProject.setState({ leveling: false });
    vi.spyOn(toast, "error").mockImplementation(() => undefined as never);
    vi.mocked(api.soundListen).mockResolvedValueOnce(null as never);
    await autoSound();
    expect(useProject.getState().leveling).toBe(false);
    expect(spec()).toBeUndefined();
  });

  it("原本自己設的大小聲差距不留：由它重新挑（還沒分析完就不指定）", async () => {
    useEdits.getState().commit(M, "小聲拉大", { sound: { ...START, rangeDb: 12, compWas: { on: START.comp.on, threshold: START.comp.threshold, ratio: START.comp.ratio } } });
    await autoSound();
    expect([spec()?.rangeDb, spec()?.compWas]).toEqual([0, null]);
  });

  it("一步一步往前走，做完視窗自己收掉", async () => {
    const seen: (number | null)[] = [];
    const un = useSound.subscribe((s, p) => void (s.step !== p.step && seen.push(s.step)));
    await autoSound();
    un();
    expect(seen).toEqual([0, 1, 2, 3, 4, null]);
  });

  it("聽到一半取消：什麼都不套，逐段平衡放回去；馬上再按一次照常做完", async () => {
    useProject.setState({ leveling: false });
    let go: (v: never) => void = () => {};
    vi.mocked(api.soundListen).mockReturnValueOnce(new Promise((r) => (go = r)));
    const first = autoSound();
    await vi.waitFor(() => expect(useSound.getState().step).toBe(1));
    stopAuto();
    expect([useSound.getState().step, useProject.getState().leveling]).toEqual([null, false]);
    const second = autoSound();
    go({ floor_db: -70, voice_db: -28, steady_db: -30, spread_db: 12 } as never);
    await first;
    expect(spec()).toBeUndefined();
    expect(useProject.getState().leveling).toBe(true);
    await second;
    expect(spec()?.comp.threshold).toBe(-18);
  });

  it("第一次用直接套，不出聲", async () => {
    await autoSound();
    expect(spec()?.comp).toMatchObject({ on: true, threshold: -18, ratio: 4 });
    expect(undo).not.toHaveBeenCalled();
  });

  it("蓋掉手動設定時給一顆復原，按了就回到原本的", async () => {
    const mine = { ...START, comp: { ...START.comp, on: true, threshold: -12 }, gainDb: 5 };
    useEdits.getState().commit(M, "臨界值", { sound: mine });
    await autoSound();
    expect(spec()?.comp.threshold).toBe(-18);
    expect(undo).toHaveBeenCalledTimes(1);
    undo.mock.calls[0][1]();
    expect(spec()).toEqual(mine);
  });
});
