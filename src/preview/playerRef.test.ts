// 最後更新：2026-12-25 22:23（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：測試空白鍵從播放線播、點哪裡就到哪裡
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isRangePlaying, jumpTo, lastRangeStop, playRange, setPlayer, stopRange, togglePlayback } from "./playerRef";
import { useTimeline } from "../store/timeline";
import { bindGainTarget, currentGain, __resetGains } from "./previewGain";
import { __setScheduler } from "./ticker";

/** 夠用的假 <audio>：只有 playRange 會碰到的欄位。 */
function fakeAudio() {
  const listeners = new Map<string, Set<() => void>>();
  const el = {
    src: "asset://fake.m4a",
    currentTime: 0,
    paused: true,
    volume: 1,
    playbackRate: 1,
    // 瀏覽器的媒體事件是排進 task queue 的，不是同步派發 —— 這個時序差正是被修掉的那個 bug。
    play: vi.fn(
      () =>
        new Promise<void>((res) => {
          el.paused = false;
          setTimeout(() => {
            el.emit("playing");
            res();
          }, 0);
        }),
    ),
    pause: vi.fn(() => {
      el.paused = true;
      setTimeout(() => el.emit("pause"), 0);
    }),
    addEventListener(type: string, fn: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
    /** 手動派發（模擬瀏覽器非同步送出的事件）。 */
    emit(type: string) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn();
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
  return el;
}

/** 手動推進的假 rAF。 */
function fakeTicker() {
  const q = new Map<number, () => void>();
  let next = 1;
  __setScheduler(
    (cb) => {
      const h = next++;
      q.set(h, cb);
      return h;
    },
    (h) => {
      q.delete(h);
    },
  );
  return () => {
    const now = [...q.values()];
    q.clear();
    for (const cb of now) cb();
  };
}

describe("playRange", () => {
  let el: ReturnType<typeof fakeAudio>;
  let frame: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    __resetGains();
    el = fakeAudio();
    setPlayer(el as unknown as HTMLAudioElement);
    bindGainTarget(el as unknown as HTMLAudioElement);
    frame = fakeTicker();
  });

  afterEach(() => {
    stopRange();
    setPlayer(null);
    bindGainTarget(null);
    vi.useRealTimers();
  });

  it("從 startMs 開始播並記錄預聽範圍", () => {
    playRange(2000, 4000, { skip: false });
    expect(el.currentTime).toBeCloseTo(2, 6);
    expect(el.play).toHaveBeenCalled();
    expect(isRangePlaying()).toBe(true);
  });

  it("呼叫前剛好 pause 過的那顆事件不能把這次播放殺掉", async () => {
    // 呼叫端先 pause()，那顆事件會晚一步打中我們剛掛上的監聽器，把這次播放當場殺掉。
    el.pause();
    playRange(2000, 4000, { skip: false });
    await vi.runAllTimersAsync(); // 遲到的 pause 先到，接著才是 playing
    expect(isRangePlaying()).toBe(true);
    expect(lastRangeStop()?.reason).not.toBe("pause-event");
  });

  it("真的被使用者按暫停才收工", async () => {
    playRange(2000, 4000, { skip: false });
    await vi.runAllTimersAsync(); // 讓 play() 的 promise 完成 → started = true
    el.pause();
    await vi.runAllTimersAsync();
    expect(isRangePlaying()).toBe(false);
    expect(lastRangeStop()?.reason).toBe("pause-event");
  });

  it("播到尾端自然結束：呼叫 onEnd、放掉音量、退訂 ticker", async () => {
    const onEnd = vi.fn();
    playRange(2000, 4000, { skip: false, onEnd });
    await vi.runAllTimersAsync();
    el.currentTime = 4.0;
    frame();
    await vi.runAllTimersAsync();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(isRangePlaying()).toBe(false);
    expect(el.paused).toBe(true);
    expect(currentGain()).toBe(1);
    expect(lastRangeStop()?.reason).toBe("natural");
  });

  it("手動停止不算自然結束（不呼叫 onEnd）", async () => {
    const onEnd = vi.fn();
    const stop = playRange(2000, 4000, { skip: false, onEnd });
    await vi.runAllTimersAsync();
    stop();
    expect(onEnd).not.toHaveBeenCalled();
    expect(lastRangeStop()?.reason).toBe("manual");
  });

  it("loop 到尾端回到開頭而不是停止", async () => {
    playRange(2000, 4000, { skip: false, loop: true });
    await vi.runAllTimersAsync();
    el.currentTime = 4.2;
    frame();
    expect(el.currentTime).toBeCloseTo(2, 6);
    expect(isRangePlaying()).toBe(true);
  });

  it("使用者跳離這段就結束範圍模式", async () => {
    playRange(5000, 9000, { skip: false });
    await vi.runAllTimersAsync();
    el.currentTime = 1.0;
    frame();
    expect(isRangePlaying()).toBe(false);
    expect(lastRangeStop()?.reason).toBe("left-range");
  });

  it("尾端進入音量斜坡，結束後把 range 增益還原", async () => {
    playRange(2000, 4000, { skip: false });
    await vi.runAllTimersAsync();
    el.currentTime = 3.985; // 距離尾端 15 ms，在 30 ms 斜坡內
    frame();
    expect(currentGain()).toBeLessThan(1);
    expect(currentGain()).toBeGreaterThan(0);
    await vi.runAllTimersAsync(); // 精準收尾的 setTimeout 到期
    expect(isRangePlaying()).toBe(false);
    expect(currentGain()).toBe(1);
  });

  it("連續兩次 playRange：前一次要乾淨收掉，不留監聽器", async () => {
    playRange(1000, 2000, { skip: false });
    await vi.runAllTimersAsync();
    playRange(5000, 6000, { skip: false });
    await vi.runAllTimersAsync();
    expect(el.listenerCount("pause")).toBe(1);
    expect(el.listenerCount("playing")).toBe(1);
    expect(isRangePlaying()).toBe(true);
  });

  it("沒有播放器時安靜地不做事", () => {
    setPlayer(null);
    expect(() => playRange(0, 1000, { skip: false })()).not.toThrow();
    expect(isRangePlaying()).toBe(false);
  });
});

describe("跟 DaVinci Resolve 一樣的播放", () => {
  let el: ReturnType<typeof fakeAudio>;
  beforeEach(() => {
    fakeTicker();
    el = fakeAudio();
    setPlayer(el as unknown as HTMLAudioElement);
    useTimeline.setState({ selection: { startMs: 10_000, endMs: 20_000 }, loopSelection: false });
  });
  afterEach(() => {
    stopRange();
    setPlayer(null);
    useTimeline.setState({ selection: null, loopSelection: false });
    __resetGains();
  });

  it("標了入出點，空白鍵還是從播放線開始", () => {
    el.currentTime = 3;
    togglePlayback();
    expect(el.paused).toBe(false);
    expect(el.currentTime).toBe(3);
    expect(isRangePlaying()).toBe(false);
    togglePlayback();
    expect(el.paused).toBe(true);
  });

  it("開著循環才會繞著選取播", () => {
    useTimeline.setState({ loopSelection: true });
    el.currentTime = 3;
    togglePlayback();
    expect(el.currentTime).toBe(10);
    expect(isRangePlaying()).toBe(true);
  });

  it("只在播某一段的時候點別的地方：從那裡接著播，不會停掉", () => {
    playRange(10_000, 20_000, { skip: false });
    jumpTo(40_000);
    expect(isRangePlaying()).toBe(false);
    expect(el.currentTime).toBe(40);
    expect(el.paused).toBe(false);
  });

  it("暫停時點一下只移動，不會自己播", () => {
    jumpTo(40_000);
    expect(el.currentTime).toBe(40);
    expect(el.paused).toBe(true);
  });
});
