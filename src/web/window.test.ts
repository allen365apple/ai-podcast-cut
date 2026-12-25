// 最後更新：2026-12-26 00:04（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：認得哪些瀏覽器能開獨立視窗
import { describe, expect, it } from "vitest";
import { appBrowser } from "./window";

const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";

describe("appBrowser", () => {
  it("Edge、Chrome、Brave 可以", () => {
    expect(appBrowser(`${mac} Chrome/150.0.0.0 Safari/537.36 Edg/150.0.0.0`, false)).toBe("edge");
    expect(appBrowser(`${mac} Chrome/150.0.0.0 Safari/537.36`, false)).toBe("chrome");
    expect(appBrowser(`${mac} Chrome/150.0.0.0 Safari/537.36`, true)).toBe("brave");
  });
  it("其他瀏覽器與其他系統不行", () => {
    expect(appBrowser("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15", false)).toBeNull();
    expect(appBrowser("Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:150.0) Gecko/20100101 Firefox/150.0", false)).toBeNull();
    expect(appBrowser("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Edg/150.0.0.0", false)).toBeNull();
  });
});
