// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增測試
import { describe, expect, it } from "vitest";
import { Stretch } from "./stretch";

const SR = 48_000;
const HOP = 480;

/** 用 rate 播一段，拿到 seconds 秒的輸出。 */
function run(rate: number, f: (i: number) => number, seconds: number): Float32Array {
  const s = new Stretch(rate);
  const out = new Float32Array(Math.round((seconds * SR) / HOP) * HOP);
  let fed = 0;
  for (let at = 0; at < out.length; at += HOP * 10) {
    const n = Math.min(HOP * 10, out.length - at);
    const need = s.need(n);
    const x = Float32Array.from({ length: need }, (_, i) => f(fed + i));
    s.feed(x, x.slice());
    fed += need;
    out.set(s.take(n).l, at);
  }
  return out;
}

/** 某個頻率的強度（Goertzel）。 */
function tone(x: Float32Array, hz: number): number {
  let [re, im] = [0, 0];
  for (let i = 0; i < x.length; i++) {
    re += x[i] * Math.cos((2 * Math.PI * hz * i) / SR);
    im += x[i] * Math.sin((2 * Math.PI * hz * i) / SR);
  }
  return (2 * Math.hypot(re, im)) / x.length;
}

describe("變速不變調", () => {
  it.each([0.5, 1.5, 2, 4])("%f 倍：音高不變、大小聲差不多、沒有接縫的喀聲", (rate) => {
    const y = run(rate, (i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / SR), 1);
    expect(tone(y, 220)).toBeGreaterThan(0.45);
    expect(tone(y, 220 * rate)).toBeLessThan(0.05);
    // 220 Hz、振幅 0.5 的正弦，相鄰兩格最多差 0.0144
    let jump = 0;
    for (let i = 1; i < y.length; i++) jump = Math.max(jump, Math.abs(y[i] - y[i - 1]));
    expect(jump).toBeLessThan(0.025);
  });

  it.each([0.5, 1.5, 2, 4])("%f 倍：位置不會愈跑愈偏", (rate) => {
    // 每 0.5 秒一聲短促的「嗶」
    const y = run(rate, (i) => (i % 24_000 < 1200 ? Math.sin((2 * Math.PI * 1000 * i) / SR) : 0), 5);
    const hits: number[] = [];
    let last = -SR;
    y.forEach((v, i) => {
      if (Math.abs(v) < 0.3 || i - last < 2400 / rate) return void (Math.abs(v) >= 0.3 && (last = i));
      hits.push((i * rate) / 24_000);
      last = i;
    });
    expect(hits.length).toBeGreaterThan(3);
    for (const h of hits) expect(Math.abs(h - Math.round(h)), `第 ${h} 聲`).toBeLessThan((0.05 * SR * Math.max(1, rate)) / 24_000);
  });

  it("沒有聲音就是沒有聲音", () => {
    expect(run(2, () => 0, 0.2).every((v) => v === 0)).toBe(true);
  });
});
