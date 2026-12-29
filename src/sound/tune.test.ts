// 最後更新：2026-12-29 16:05（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：補：自動調整打開逐段平衡之後按復原，逐段平衡也關回去
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { toast } from "../ui";
import { START } from "./spec";
import { autoSound } from "./tune";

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
