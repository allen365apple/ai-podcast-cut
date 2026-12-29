// 最後更新：2026-12-25 22:40（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：提示文字拆解的測試
import { describe, expect, it } from "vitest";
import { splitTip } from "./tip";

describe("splitTip", () => {
  it("名稱與快捷鍵分開，Mac 顯示符號", () => {
    expect(splitTip("剪掉這段（Delete）", true)).toEqual({ name: "剪掉這段", keys: "⌦", more: undefined });
    expect(splitTip("滑過就播（Shift+S）", true)).toEqual({ name: "滑過就播", keys: "⇧S", more: undefined });
    expect(splitTip("儲存專案（Ctrl+S）", false)).toEqual({ name: "儲存專案", keys: "Ctrl+S", more: undefined });
    expect(splitTip("儲存專案（⌘S）\n尚未儲存", true)).toEqual({ name: "儲存專案", keys: "⌘S", more: "尚未儲存" });
  });
  it("快捷鍵後面的說明放第二行", () => {
    expect(splitTip("前進（L）—— 再按加速", true)).toEqual({ name: "前進", keys: "L", more: "再按加速" });
  });
  it("括號裡不是快捷鍵就當說明", () => {
    expect(splitTip("只保留這段（頭尾剪掉）")).toEqual({ name: "只保留這段", more: "頭尾剪掉" });
  });
  it("短句不拆", () => {
    expect(splitTip("響度：偏小聲")).toEqual({ name: "響度：偏小聲" });
  });
});
