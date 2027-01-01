// 最後更新：2026-12-31 08:05（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：點一下照舊、拖過才算拖、Esc 取消、放開那一下不變成點擊
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edgePull, hold } from "./hold";

let on: Record<string, ((e: never) => void)[]> = {};
const fire = (type: string, e: object = {}) => [...(on[type] ?? [])].forEach((f) => f({ pointerId: 1, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...e } as never));
beforeEach(() => {
  on = {};
  vi.useFakeTimers();
  vi.stubGlobal("window", {
    addEventListener: (t: string, f: never) => void (on[t] ??= []).push(f),
    removeEventListener: (t: string, f: never) => void (on[t] = (on[t] ?? []).filter((x) => x !== f)),
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const press = (start = true) => {
  const h = { start: vi.fn(() => start), move: vi.fn(), scroll: vi.fn(() => false), end: vi.fn() };
  hold({ pointerId: 1, clientX: 10, clientY: 10 } as never, h);
  return h;
};
const left = () => Object.values(on).flat().length;

describe("按住拖", () => {
  it("手抖一點點還是點一下", () => {
    const h = press();
    fire("pointermove", { clientX: 12, clientY: 11 });
    fire("pointerup", { clientX: 12, clientY: 11 });
    expect(h.start).not.toHaveBeenCalled();
    expect(h.end).not.toHaveBeenCalled();
    expect(left()).toBe(0);
  });
  it("拖過就算拖；放開後的那個點擊吃掉，下一次的不吃", () => {
    const h = press();
    fire("pointermove", { clientX: 10, clientY: 40 });
    fire("pointerup", { clientX: 10, clientY: 40 });
    expect(h.end).toHaveBeenCalledWith(true, { clientX: 10, clientY: 40 });
    expect(on.click).toHaveLength(1);
    vi.runAllTimers();
    expect(left()).toBe(0);
  });
  it("Esc 取消：只算一次，放開也不會變成點擊", () => {
    const h = press();
    fire("pointermove", { clientX: 10, clientY: 40 });
    fire("keydown", { key: "Escape" });
    fire("pointermove", { clientX: 10, clientY: 80 });
    fire("pointerup", {});
    expect(h.end).toHaveBeenCalledTimes(1);
    expect(h.end.mock.calls[0][0]).toBe(false);
    expect(h.move).toHaveBeenCalledTimes(1);
    expect(on.click).toHaveLength(1);
  });
  it("拖不起來的（鎖住）：不拖，也不會變成點擊", () => {
    const h = press(false);
    fire("pointermove", { clientX: 10, clientY: 40 });
    fire("pointermove", { clientX: 10, clientY: 60 });
    fire("pointerup", {});
    expect(h.start).toHaveBeenCalledTimes(1);
    expect(h.end).not.toHaveBeenCalled();
    expect(on.click).toHaveLength(1);
  });
  it("切到別的視窗就取消", () => {
    const h = press();
    fire("pointermove", { clientX: 10, clientY: 40 });
    fire("blur");
    expect(h.end.mock.calls[0][0]).toBe(false);
    expect(left()).toBe(0);
  });
  it("越靠近邊邊捲越快，中間不捲", () => {
    expect(edgePull(100, 0, 200)).toBe(0);
    expect(edgePull(10, 0, 200)).toBeLessThan(0);
    expect(edgePull(195, 0, 200)).toBeGreaterThan(edgePull(170, 0, 200));
    expect(edgePull(-500, 0, 200)).toBe(-18);
  });
});
