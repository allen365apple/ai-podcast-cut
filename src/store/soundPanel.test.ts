// 最後更新：2026-12-28 17:44（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：左上角加節目標誌與名稱；效果與修復從選單搬到右上角的效果面板
import { describe, expect, it } from "vitest";
import { readPlace } from "./soundPanel";

describe("聲音面板的位置", () => {
  it("沒存過：關著，打開時在最右邊", () => {
    expect(readPlace(null)).toMatchObject({ open: false, dock: "right" });
  });
  it("存過的照舊；壞掉的內容不會讓面板打不開", () => {
    expect(readPlace('{"open":true,"dock":"float","x":300,"y":120}')).toEqual({ open: true, tab: "sound", dock: "float", x: 300, y: 120 });
    expect(readPlace('{"dock":"top","x":"a"}')).toEqual({ open: false, tab: "sound", dock: "right", x: 80, y: 80 });
    expect(readPlace('{"open":true,"tab":"effect"}')).toMatchObject({ open: true, tab: "effect" });
    expect(readPlace('{"tab":"other"}')).toMatchObject({ tab: "sound" });
    expect(readPlace("null")).toMatchObject({ dock: "right" });
    expect(readPlace("{")).toMatchObject({ dock: "right" });
  });
});
