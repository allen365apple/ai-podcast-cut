// 最後更新：2026-12-26 02:55（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：加上播放器跳完會先停住再往前跳的情況
import { describe, expect, it } from "vitest";
import { createJoinCover, type LiveJoin } from "./joinCover";
import { moveEdited } from "./skip";

/** 假的播放器：照虛擬時間前進；跳位置要花時間，起播也有延遲。 */
function deck(clock: { t: number }, opts: { seekMs?: number; startMs?: number; dead?: boolean; freezeMs?: number; leapMs?: number } = {}) {
  let pos = 0;
  let last = 0;
  let readyAt = 0;
  let paused = true;
  let frozen = false;
  const sync = () => {
    // 真的瀏覽器：跳完先走一點點就停住，走個 40 ms 位置再往前跳一下
    const from = readyAt + (opts.freezeMs ?? 0);
    if (frozen && !paused && clock.t >= from + 40) {
      frozen = false;
      pos += (opts.leapMs ?? 0) / 1000;
    }
    if (!paused && !opts.dead) pos += Math.max(0, clock.t - Math.max(last, from)) * (d.playbackRate / 1000);
    last = clock.t;
  };
  const d = {
    seeks: [] as number[],
    playbackRate: 1,
    duration: 600,
    readyState: 4,
    get paused() {
      return paused;
    },
    get seeking() {
      return clock.t < readyAt && !paused ? true : clock.t < readyAt;
    },
    get currentTime() {
      sync();
      return pos;
    },
    set currentTime(v: number) {
      sync();
      pos = v + (opts.freezeMs && !paused ? 0.002 : 0);
      frozen = !!opts.freezeMs && !paused;
      d.seeks.push(v);
      readyAt = clock.t + (opts.seekMs ?? 30);
    },
    play() {
      sync();
      paused = false;
      readyAt = Math.max(readyAt, clock.t + (opts.startMs ?? 15));
      return Promise.resolve();
    },
    pause() {
      sync();
      paused = true;
    },
  };
  return d;
}

const J: LiveJoin = { startMs: 10_000, endMs: 20_000, halfMs: 100 };

function setup(joins: LiveJoin[], o: { rate?: number; from?: number; seekMs?: number; dead?: boolean; freezeMs?: number; leapMs?: number } = {}) {
  const clock = { t: 0 };
  const main = deck(clock, { seekMs: o.seekMs, freezeMs: o.freezeMs, leapMs: o.leapMs });
  const cover = deck(clock, { seekMs: o.seekMs, dead: o.dead });
  main.playbackRate = o.rate ?? 1;
  const gains = { main: 1, cover: 0 };
  const jc = createJoinCover({ main, cover, now: () => clock.t, setGains: (m, c) => ((gains.main = m), (gains.cover = c)) });
  main.currentTime = (o.from ?? 8000) / 1000;
  jc.onSeeking();
  jc.setJoins(joins);
  clock.t += 100;
  void main.play();
  /** 每 4 ms 走一步，記下「現在聽到的是哪裡、多大聲」。 */
  const run = (ms: number) => {
    const log: { t: number; power: number; heard: number[] }[] = [];
    for (let i = 0; i < ms / 4; i++) {
      clock.t += 4;
      jc.step();
      const heard: number[] = [];
      const on = (d: typeof main, g: number) => !d.paused && !d.seeking && g > 0.05 && heard.push(d.currentTime * 1000);
      on(main, gains.main);
      on(cover, gains.cover);
      const p = (d: typeof main, g: number) => (d.paused || d.seeking ? 0 : g * g);
      log.push({ t: clock.t, power: p(main, gains.main) + p(cover, gains.cover), heard });
    }
    return log;
  };
  return { clock, main, cover, gains, jc, run };
}

describe("joinCover", () => {
  for (const rate of [1, 2]) {
    it(`${rate} 倍速：整段都有聲音，只在接點附近聽到剪掉的 0.1 秒，最後換回主機`, () => {
      const s = setup([J], { rate });
      const log = s.run(4000 / rate);
      // 起播那一下不算
      const after = log.slice(20);
      expect(Math.min(...after.map((x) => x.power))).toBeGreaterThan(0.45);
      expect(Math.max(...after.map((x) => x.power))).toBeLessThan(1.1);
      for (const x of after) for (const h of x.heard) expect(h > J.startMs + 130 && h < J.endMs - 130).toBe(false);
      expect(s.jc.phase()).toBe("idle");
      expect(s.gains).toEqual({ main: 1, cover: 0 });
      expect(s.cover.paused).toBe(true);
      // 沒有多播也沒有漏播：聽到的長度跟走過的時間一樣
      const played = s.main.currentTime * 1000 - J.endMs + (J.startMs - 8000);
      expect(Math.abs(played - (s.clock.t - 100) * rate)).toBeLessThan(120);
    });
  }

  for (const rate of [1, 2]) {
    it(`${rate} 倍速：主機跳完會先停住再往前跳一下，換回來時兩邊還是同一個位置`, () => {
      const s = setup([J], { rate, seekMs: 48, freezeMs: 46, leapMs: 38 });
      let off: number | null = null;
      for (let i = 0; i < 1000 && off === null; i++) {
        s.run(4);
        if (s.jc.phase() === "return") off = (s.main.currentTime - s.cover.currentTime) * 1000;
      }
      expect(off).not.toBeNull();
      expect(Math.abs(off! / rate)).toBeLessThanOrEqual(6);
    });
  }

  it("副機卡住：照舊直接跳，主機的音量還在", () => {
    const s = setup([J], { dead: true });
    s.run(4000);
    expect(s.gains).toEqual({ main: 1, cover: 0 });
    expect(s.main.currentTime * 1000).toBeGreaterThan(J.endMs);
  });

  it("從剪點前面一點點起播：來不及準備就直接跳", () => {
    const s = setup([J], { from: 9950 });
    s.run(400);
    expect(s.main.currentTime * 1000).toBeGreaterThan(J.endMs);
    expect(s.gains).toEqual({ main: 1, cover: 0 });
  });

  it("接到一半按停：停在聽到的地方，不會停在剪掉的那一段", () => {
    for (const ms of [1960, 2050, 2110, 2150, 2200]) {
      const s = setup([J]);
      s.run(ms);
      s.main.pause();
      s.jc.stop();
      const at = s.main.currentTime * 1000;
      expect(at <= J.startMs || at >= J.endMs).toBe(true);
      expect(s.gains).toEqual({ main: 1, cover: 0 });
      expect(s.cover.paused).toBe(true);
    }
  });

  it("接到一半點別的地方：馬上從那裡播", () => {
    const s = setup([J]);
    s.run(2060);
    s.main.currentTime = 40;
    expect(s.jc.onSeeking()).toBe(false);
    expect(s.gains).toEqual({ main: 1, cover: 0 });
    s.run(200);
    expect(s.main.currentTime).toBeGreaterThan(40);
    expect(s.main.currentTime).toBeLessThan(40.4);
  });

  it("邊播邊剪：別的地方多了一刀，正在接的這一刀照樣接完；這一刀被復原就不跳", () => {
    const a = setup([J]);
    a.run(2010);
    expect(a.jc.phase()).toBe("fading");
    a.jc.setJoins([J, { startMs: 50_000, endMs: 60_000, halfMs: 100 }]);
    expect(a.jc.phase()).toBe("fading");
    const b = setup([J]);
    b.run(1990);
    b.jc.setJoins([]);
    b.run(500);
    expect(b.main.currentTime * 1000).toBeLessThan(11_000);
    expect(b.gains).toEqual({ main: 1, cover: 0 });
  });

  it("兩刀靠得很近也接得過去", () => {
    const next = { startMs: 20_300, endMs: 25_000, halfMs: 60 };
    const s = setup([J, next]);
    const log = s.run(3500);
    expect(s.main.currentTime * 1000).toBeGreaterThan(next.endMs);
    for (const x of log) for (const h of x.heard) expect(h > J.startMs + 130 && h < J.endMs - 130).toBe(false);
  });

  it("剪到檔案結尾：直接跳到底，不叫副機", () => {
    const s = setup([{ startMs: 590_000, endMs: 600_000, halfMs: 12 }], { from: 589_000 });
    s.run(1500);
    expect(s.main.currentTime).toBeGreaterThanOrEqual(600);
    expect(s.cover.paused).toBe(true);
  });
});

describe("moveEdited", () => {
  const cuts = [{ startMs: 1000, endMs: 5000 }, { startMs: 6000, endMs: 9000 }];
  it("剪掉的地方不算長度，往左不會卡在接點", () => {
    expect(moveEdited(cuts, 5008, -33)).toBe(975);
    expect(moveEdited(cuts, 5000, -33)).toBe(967);
    expect(moveEdited(cuts, 9500, -2000)).toBe(500);
    expect(moveEdited(cuts, 500, 1000)).toBe(5500);
    expect(moveEdited(cuts, 900, 2000)).toBe(9900);
    expect(moveEdited(cuts, 3000, 0)).toBe(5000);
    expect(moveEdited(cuts, 200, -500)).toBe(0);
    expect(moveEdited([], 200, 300)).toBe(500);
  });
  it("按住往左走得完整條，每一步都在往左", () => {
    let at = 10_000;
    for (let i = 0; i < 200 && at > 0; i++) {
      const n = moveEdited(cuts, at, -33);
      expect(n).toBeLessThan(at);
      at = n;
    }
    expect(at).toBe(0);
  });
});
