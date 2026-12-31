// 最後更新：2026-12-30 16:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：剪輯經驗預設勾不勾、能不能傳問到了沒
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { readKeep, rememberKeep } from "./save";
import { useShare } from "./share";

const kept = new Map<string, string>();

beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
});

describe("剪輯經驗要不要勾", () => {
  it("能傳的預設勾起來，不能傳的預設不勾", () => {
    expect([readKeep(true), readKeep(false)]).toEqual([true, false]);
  });
  it("以前預設不勾時留下的「沒勾」不算", () => {
    kept.set("aicut:cutNotes", "0");
    expect(readKeep(true)).toBe(true);
  });
  it("自己取消的之後照樣記住，兩種各記各的", () => {
    rememberKeep(true, false);
    expect([readKeep(true), readKeep(false)]).toEqual([false, false]);
    rememberKeep(false, true);
    expect([readKeep(true), readKeep(false)]).toEqual([false, true]);
    rememberKeep(true, true);
    expect(readKeep(true)).toBe(true);
  });
  it("讀不到上次的選擇就不勾，不替他傳", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
    });
    expect(readKeep(true)).toBe(false);
  });
});

it("還沒問到之前不當成不能傳；舊的主程式沒有這個指令就是不能傳", async () => {
  expect(useShare.getState()).toMatchObject({ on: false, known: false });
  const ask = vi.spyOn(api, "notesOn").mockResolvedValueOnce(true);
  await useShare.getState().load();
  expect(useShare.getState()).toMatchObject({ on: true, known: true });
  ask.mockRejectedValueOnce(new Error("unknown command"));
  await useShare.getState().load();
  expect(useShare.getState()).toMatchObject({ on: false, known: true });
});
