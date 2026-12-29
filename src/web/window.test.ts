// 最後更新：2026-12-29 17:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：補測試：讀回上次剪到哪裡
import { describe, expect, it } from "vitest";
import { appBrowser, readPlace } from "./window";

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

describe("readPlace", () => {
  const view = { pxPerSec: 120, zoomed: null, viewStartMs: 5000, viewTop: 0, markInMs: 1000, markOutMs: null };
  it("同一個專案才用", () => {
    const raw = JSON.stringify({ path: "/a.aicut.json", ms: 8000, view });
    expect(readPlace(raw, "/a.aicut.json")).toEqual({ path: "/a.aicut.json", ms: 8000, view });
    expect(readPlace(raw, "/b.aicut.json")).toBeNull();
    expect(readPlace(null, "/a.aicut.json")).toBeNull();
  });
  it("舊的紀錄只有播放線", () => {
    expect(readPlace(JSON.stringify({ path: "/a", ms: 3 }), "/a")).toEqual({ path: "/a", ms: 3 });
  });
  it("壞掉的數字不會弄壞時間軸", () => {
    expect(readPlace("{oops", "/a")).toBeNull();
    expect(readPlace(JSON.stringify({ path: "/a", ms: "8" }), "/a")).toBeNull();
    expect(readPlace(JSON.stringify({ path: "/a", ms: 1, view: { pxPerSec: 0, zoomed: "x", viewStartMs: -4, markInMs: null } }), "/a")?.view).toEqual({ pxPerSec: null, zoomed: null, viewStartMs: 0, viewTop: 0, markInMs: null, markOutMs: null });
  });
});
