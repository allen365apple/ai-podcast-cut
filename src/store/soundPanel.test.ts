// 最後更新：2026-12-29 07:44（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：聲音、效果各自開關的測試
import { beforeEach, describe, expect, it } from "vitest";
import { readPlace, useSoundPanel } from "./soundPanel";

describe("聲音面板的位置", () => {
  it("沒存過：關著，打開時在最右邊", () => {
    expect(readPlace(null)).toMatchObject({ open: false, dock: "right" });
  });
  it("存過的照舊；壞掉的內容不會讓面板打不開", () => {
    expect(readPlace('{"open":true,"dock":"float","x":300,"y":120}')).toEqual({ open: true, tab: "sound", also: false, dock: "float", x: 300, y: 120 });
    expect(readPlace('{"dock":"top","x":"a"}')).toEqual({ open: false, tab: "sound", also: false, dock: "right", x: 80, y: 80 });
    expect(readPlace('{"open":true,"tab":"effect"}')).toMatchObject({ open: true, tab: "effect" });
    expect(readPlace('{"tab":"other"}')).toMatchObject({ tab: "sound" });
    expect(readPlace("null")).toMatchObject({ dock: "right" });
    expect(readPlace("{")).toMatchObject({ dock: "right" });
    // 另一頁也開著：關著的時候不算
    expect(readPlace('{"open":true,"tab":"effect","also":true}')).toMatchObject({ open: true, tab: "effect", also: true });
    expect(readPlace('{"open":false,"also":true}')).toMatchObject({ also: false });
  });
});

describe("聲音、效果各自開關", () => {
  beforeEach(() => useSoundPanel.setState({ open: false, tab: "sound", sound: false, effect: false }));
  const now = () => {
    const { open, tab, sound, effect } = useSoundPanel.getState();
    return { open, tab, sound, effect };
  };

  it("兩塊可以同時開；關掉一塊，另一塊還在", () => {
    const s = useSoundPanel.getState();
    s.toggle("sound");
    expect(now()).toEqual({ open: true, tab: "sound", sound: true, effect: false });
    s.toggle("effect");
    expect(now()).toEqual({ open: true, tab: "effect", sound: true, effect: true });
    s.hide("effect");
    expect(now()).toEqual({ open: true, tab: "sound", sound: true, effect: false });
    s.toggle("sound");
    expect(now()).toEqual({ open: false, tab: "sound", sound: false, effect: false });
  });

  it("叫它出來：已經開著的也會通知（被別的分頁蓋住的要翻到前面）", () => {
    const s = useSoundPanel.getState();
    s.show("effect");
    const n = useSoundPanel.getState().nonce;
    s.show("effect");
    expect(useSoundPanel.getState().nonce).toBe(n + 1);
    expect(now()).toMatchObject({ effect: true, tab: "effect" });
  });
});
