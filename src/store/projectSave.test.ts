// 最後更新：2026-12-25 22:12（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增存檔途中修改與存檔失敗的測試
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("__APP_VERSION__", "test");
const projectSave = vi.fn<(path: string, doc: unknown) => Promise<void>>();
vi.mock("../api", () => ({ api: { projectSave } }));
const { isSaving, useProject } = await import("./project");

beforeEach(() => {
  projectSave.mockReset().mockResolvedValue(undefined);
  useProject.getState().newProject();
  useProject.setState({ dirty: true });
});

describe("saveTo", () => {
  it("寫檔途中又改了東西：存完仍然是未儲存", async () => {
    projectSave.mockImplementation(async () => {
      expect(isSaving()).toBe(true);
      useProject.getState().markDirty();
    });
    await useProject.getState().saveTo("/a.aicut.json");
    expect(useProject.getState()).toMatchObject({ dirty: true, path: "/a.aicut.json" });
    expect(isSaving()).toBe(false);
  });

  it("沒有再改就是已儲存", async () => {
    await useProject.getState().saveTo("/a.aicut.json");
    expect(useProject.getState().dirty).toBe(false);
  });

  it("寫檔失敗：維持未儲存，路徑不變", async () => {
    projectSave.mockRejectedValue(new Error("disk full"));
    await expect(useProject.getState().saveTo("/a.aicut.json")).rejects.toThrow("disk full");
    expect(useProject.getState()).toMatchObject({ dirty: true, path: null });
  });
});
