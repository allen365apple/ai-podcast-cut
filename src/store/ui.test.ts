// 最後更新：2026-12-28 17:28（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：預設只亮現在這句、加行距、每一列前面有播放鈕、縮放以播放線為中心
import { describe, expect, it } from "vitest";
import { parsePersisted } from "./ui";

describe("ui store：持久化還原", () => {
  it("第一次裝（沒存過）→ 簡易", () => {
    expect(parsePersisted(null).mode).toBe("simple");
  });
  it("升級前的舊 blob（沒有 mode）→ 專業，老用戶不會被丟進簡易", () => {
    expect(parsePersisted(JSON.stringify({ tab: "index", railOpen: false, railWidth: 400, density: "compact" })).mode).toBe("pro");
  });
  it("存過 simple 就是 simple；profile / hintsSeen 要驗型別", () => {
    const p = parsePersisted(JSON.stringify({ mode: "simple", profile: "music", hintsSeen: ["a", 3, null, "b"] }));
    expect(p.mode).toBe("simple");
    expect(p.profile).toBe("music");
    expect(p.hintsSeen).toEqual(["a", "b"]);
    expect(parsePersisted(JSON.stringify({ profile: "nope" })).profile).toBeNull();
  });
  it("字級、行距超出範圍就收回來，沒選過排法就是只亮現在這句", () => {
    const look = (v: object) => (({ textSize, textView, textGap }) => [textSize, textView, textGap])(parsePersisted(JSON.stringify(v)));
    expect(look({})).toEqual([16, "focus", 100]);
    expect(look({ textSize: 30, textView: "para", textGap: 130 })).toEqual([30, "para", 130]);
    expect(look({ textSize: 500, textView: "x", textGap: 5 })).toEqual([44, "focus", 70]);
  });
  it("壞掉的 JSON → 預設（專業）", () => {
    expect(parsePersisted("{not json").mode).toBe("pro");
  });
});
