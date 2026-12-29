// 最後更新：2026-12-29 15:57（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：放大上限調高，測試跟著改
import { describe, expect, it } from "vitest";
import { usePlayback } from "./playback";
import { clampZoom, MAX_PX_PER_SEC, maxStartMs, nextZoom, pxPerSecOf, TAIL_RATIO, useTimeline } from "./timeline";

describe("timeline zoom", () => {
  it("clampZoom 夾在 [fit, MAX]", () => {
    expect(clampZoom(0.1, 2)).toBe(2);
    expect(clampZoom(10_000, 2)).toBe(MAX_PX_PER_SEC);
    expect(clampZoom(50, 2)).toBe(50);
  });
  it("nextZoom 放大從 fit 起算、縮回 fit 回 null", () => {
    expect(nextZoom(null, 2, 1.25)).toBeCloseTo(2.5);
    expect(nextZoom(2.5, 2, 0.8)).toBeNull();
    expect(nextZoom(null, 2, 0.8)).toBeNull();
    expect(nextZoom(MAX_PX_PER_SEC * 0.8, 2, 2)).toBe(MAX_PX_PER_SEC);
  });
  it("放大時播放線不會卡在邊上，看得到它前面的東西；游標縮放照游標的位置", () => {
    const x = () => ((usePlayback.getState().outMs - useTimeline.getState().viewStartMs) / 1000) * pxPerSecOf(useTimeline.getState());
    const reset = (outMs: number) => {
      usePlayback.setState({ outMs });
      useTimeline.setState({ viewWidth: 1000, durMs: 1_000_000, fitPxPerSec: 1, pxPerSec: null, viewStartMs: 0 });
    };
    reset(10_000);
    useTimeline.getState().zoomBy(50);
    expect(x()).toBeCloseTo(250);
    reset(990_000);
    useTimeline.getState().zoomBy(50);
    expect(x()).toBeCloseTo(750);
    reset(400_000);
    useTimeline.getState().zoomBy(50);
    expect(x()).toBeCloseTo(400);
    reset(10_000);
    useTimeline.getState().zoomBy(50, 10);
    expect(x()).toBeCloseTo(10);
  });
  it("符合畫面再按一次回到剛才的大小，沒放大過就看半分鐘", () => {
    usePlayback.setState({ outMs: 400_000 });
    useTimeline.setState({ viewWidth: 1000, durMs: 1_000_000, fitPxPerSec: 1, pxPerSec: null, zoomed: null, viewStartMs: 0 });
    const go = () => {
      useTimeline.getState().toggleFit();
      return useTimeline.getState().pxPerSec;
    };
    expect(go()).toBeCloseTo(1000 / 30);
    expect(go()).toBeNull();
    useTimeline.getState().setPxPerSec(80);
    expect(go()).toBeNull();
    expect(go()).toBeCloseTo(80);
    expect(useTimeline.getState().viewStartMs).toBeGreaterThan(390_000);
  });
  it("setRange 正規化並丟掉過短的選取", () => {
    const st = useTimeline.getState();
    st.setRange({ startMs: 5000.4, endMs: 1000.2 });
    expect(useTimeline.getState().range).toEqual({ startMs: 1000, endMs: 5000 });
    st.setRange({ startMs: 100, endMs: 110 });
    expect(useTimeline.getState().range).toBeNull();
  });
});

describe("入點 / 出點（I / O）", () => {
  const reset = () => {
    useTimeline.setState({ range: null, clips: [], pendingIn: null, pendingOut: null, snap: false });
  };

  it("先 I 再 O 組成一段選取", () => {
    reset();
    // 只標了入點時**不會**產生選取 —— 1 ms 的佔位會被 setRange 的下限丟掉，
    // 使用者按了 I 再按 O 就什麼都不會發生（這是實機測出來的 bug）
    expect(useTimeline.getState().markIn(5000)).toBe(false);
    expect(useTimeline.getState().range).toBeNull();
    expect(useTimeline.getState().pendingIn).toBe(5000);
    expect(useTimeline.getState().markOut(9000)).toBe(true);
    expect(useTimeline.getState().range).toEqual({ startMs: 5000, endMs: 9000 });
    expect(useTimeline.getState().pendingIn).toBeNull();
  });

  it("先 O 再 I 也可以", () => {
    reset();
    expect(useTimeline.getState().markOut(9000)).toBe(false);
    expect(useTimeline.getState().markIn(5000)).toBe(true);
    expect(useTimeline.getState().range).toEqual({ startMs: 5000, endMs: 9000 });
  });

  it("已經有選取時，I / O 只換那一端", () => {
    reset();
    useTimeline.getState().setRange({ startMs: 2000, endMs: 8000 });
    expect(useTimeline.getState().markIn(3000)).toBe(true);
    expect(useTimeline.getState().range).toEqual({ startMs: 3000, endMs: 8000 });
    expect(useTimeline.getState().markOut(7000)).toBe(true);
    expect(useTimeline.getState().range).toEqual({ startMs: 3000, endMs: 7000 });
  });

  it("出點在入點之前 → 改成重新標入點，不會做出反向選取", () => {
    reset();
    useTimeline.getState().markIn(9000);
    expect(useTimeline.getState().markOut(5000)).toBe(false);
    expect(useTimeline.getState().range).toBeNull();
    expect(useTimeline.getState().pendingOut).toBe(5000);
  });

  it("清除選取也會清掉單邊的標記", () => {
    reset();
    useTimeline.getState().markIn(5000);
    useTimeline.getState().clearSelection();
    expect(useTimeline.getState().pendingIn).toBeNull();
  });
});

describe("結尾後面留空間", () => {
  const view = { viewWidth: 1000, durMs: 1_000_000, fitPxPerSec: 1, viewStartMs: 0 };

  it("看全長時也捲得到後面半條長度", () => {
    const s = { ...view, pxPerSec: null };
    expect(maxStartMs(s)).toBeCloseTo(1_000_000 * TAIL_RATIO, -1);
    useTimeline.setState({ ...s, zoomed: null });
    useTimeline.getState().setViewStart(9_999_999);
    expect(useTimeline.getState().viewStartMs).toBeCloseTo(500_000, -1);
    useTimeline.getState().setViewStart(-50);
    expect(useTimeline.getState().viewStartMs).toBe(0);
  });

  it("放大時，結尾後面看得到的空白一路到半條長度", () => {
    // 每秒 100px：畫面是 10 秒；捲到底時畫面右邊 = 結尾 + 半條長度
    const s = { ...view, pxPerSec: 100 };
    expect(maxStartMs(s) + 10_000).toBe(1_500_000);
  });

  it("很短的檔放很大：至少還能把結尾拉進畫面", () => {
    // 2 秒的檔、畫面 10 秒：半條長度只有 1 秒，不夠捲，但不會變成負的
    expect(maxStartMs({ ...view, durMs: 2000, pxPerSec: 100 })).toBe(0);
    // 30 秒的檔、畫面 10 秒：留半條（15 秒）比「畫面的一成」多
    expect(maxStartMs({ ...view, durMs: 30_000, pxPerSec: 100 })).toBe(35_000);
  });

  it("剪短之後，捲太後面的畫面跟著收回來", () => {
    useTimeline.setState({ ...view, pxPerSec: 100, viewStartMs: 1_400_000 });
    useTimeline.getState().setDuration(100_000, false);
    expect(useTimeline.getState().viewStartMs).toBe(140_000);
  });
});
