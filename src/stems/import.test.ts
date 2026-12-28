// 最後更新：2026-12-28 19:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：匯入分軌的測試
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../api", () => ({ api: {} }));

import { byName, micsOf, outPaths, sameLength } from "./import";

describe("匯入分軌錄音", () => {
  it("前兩個聲道是混音，後面每個聲道一支麥克風；完全沒聲音的算空的", () => {
    expect(micsOf([-1.8, -1.8, -9.5, -200, -61, -60, -59.9])).toEqual([
      { channel: 3, empty: false },
      { channel: 4, empty: true },
      { channel: 5, empty: true },
      { channel: 6, empty: false },
      { channel: 7, empty: false },
    ]);
    expect(micsOf([-3, -3])).toEqual([]);
    expect(micsOf([-3, -3, Number.NaN])).toEqual([{ channel: 3, empty: true }]);
  });

  it("拆出來的檔放在錄音旁邊的資料夾", () => {
    const one = outPaths(["/rec/ep/POD00001.WAV"]);
    expect(one.mix).toBe("/rec/ep/POD00001 分軌/POD00001 混音.wav");
    expect(one.mic(3)).toBe("/rec/ep/POD00001 分軌/POD00001 聲道 3.wav");
    expect(outPaths(["C:\\rec\\a.b.wav"]).mic(4)).toBe("C:\\rec\\a.b 分軌\\a.b 聲道 4.wav");
  });

  it("幾個檔接成一份的另外放，不會蓋掉只拆第一個檔的", () => {
    const many = outPaths(["/rec/POD00001.WAV", "/rec/POD00002.WAV", "/rec/POD00003.WAV"]);
    expect(many.mic(3)).toBe("/rec/POD00001-POD00003 分軌/POD00001-POD00003 聲道 3.wav");
    expect(many.mix).not.toBe(outPaths(["/rec/POD00001.WAV"]).mix);
  });

  it("照檔名的數字排", () => {
    expect(byName(["/r/POD10.WAV", "/r/POD2.WAV", "/r/POD1.WAV"])).toEqual(["/r/POD1.WAV", "/r/POD2.WAV", "/r/POD10.WAV"]);
  });

  it("差不到 0.1 秒算一樣長", () => {
    expect(sameLength(5_418_218, 5_418_300)).toBe(true);
    expect(sameLength(5_418_218, 5_418_400)).toBe(false);
  });
});
