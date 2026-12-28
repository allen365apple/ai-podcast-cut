// 最後更新：2026-12-28 14:29（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：自動調整蓋掉手動設定時可以復原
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
    useProject.setState({ activeMediaId: M });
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
