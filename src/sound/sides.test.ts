// 最後更新：2026-12-31 02:39（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：左右一不一樣的判斷，和什麼時候才扣 3 dB
import { beforeEach, describe, expect, it, vi } from "vitest";

const pcmRead = vi.fn();
vi.mock("../api", () => ({ api: { pcmRead: (...a: unknown[]) => pcmRead(...a), pcmPrepare: () => Promise.resolve() } }));

import { useProject } from "../store/project";
import { useSound } from "../store/sound";
import { foldOf, readSides, sameSides } from "./sides";

const N = 24_000;
/** 左右交錯的一段：l、r 給每一刻的值。 */
const pair = (l: (i: number) => number, r: (i: number) => number) => Float32Array.from({ length: N * 2 }, (_, i) => (i % 2 ? r : l)(i >> 1));
const a = (i: number) => 0.3 * Math.sin(i * 0.05);
const b = (i: number) => 0.3 * Math.sin(i * 0.083 + 1);

describe("左右是不是一樣", () => {
  it("一樣、只差一點點殘響的算一樣", () => {
    expect(sameSides([pair(a, a)])).toBe(true);
    expect(sameSides([pair(a, (i) => a(i) + 0.1 * b(i))])).toBe(true);
  });
  it("不同人、只有一邊、一邊小聲一半、完全沒聲音都不算", () => {
    expect(sameSides([pair(a, b)])).toBe(false);
    expect(sameSides([pair(a, () => 0)])).toBe(false);
    expect(sameSides([pair(a, (i) => a(i) / 2)])).toBe(false);
    expect(sameSides([pair(() => 0, () => 0)])).toBe(false);
    expect(sameSides([])).toBe(false);
  });
  it("有一段是不同人在講就不算：看全部加起來，不是看第一段", () => {
    expect(sameSides([pair(a, a), pair(a, () => 0)])).toBe(false);
  });
});

describe("估壓縮器時要扣多少", () => {
  const media = (path: string, channels: number) => useProject.setState({ media: [{ id: "m", path, probe: { duration_ms: 600_000, audio: { channels } } }] as never });
  beforeEach(() => {
    pcmRead.mockReset();
    useSound.setState({ twins: {} });
  });

  it("左右一樣扣 3 dB；量過不再量", async () => {
    media("/same.wav", 2);
    pcmRead.mockImplementation(() => Promise.resolve(pair(a, a).buffer));
    expect(foldOf("m")).toBe(0);
    await Promise.all([readSides("m"), readSides("m")]);
    expect(foldOf("m")).toBeCloseTo(3.01, 2);
    const asked = pcmRead.mock.calls.length;
    await readSides("m");
    expect(pcmRead.mock.calls.length).toBe(asked);
    // 抽的地方從頭到尾，不會超出檔案
    const at = pcmRead.mock.calls.map((c) => c[1] as number);
    expect(at[0]).toBe(0);
    expect(Math.max(...at) + N).toBeLessThanOrEqual(600 * 48_000);
    expect(Math.max(...at)).toBeGreaterThan(590 * 48_000);
  });
  it("左右不同人不扣", async () => {
    media("/two.wav", 2);
    pcmRead.mockImplementation(() => Promise.resolve(pair(a, b).buffer));
    await readSides("m");
    expect(foldOf("m")).toBe(0);
  });
  it("單聲道不扣，也不用量", async () => {
    media("/mono.wav", 1);
    await readSides("m");
    expect(pcmRead).not.toHaveBeenCalled();
    expect(foldOf("m")).toBe(0);
  });
  it("讀不到就不扣，下次再試", async () => {
    media("/bad.wav", 2);
    pcmRead.mockRejectedValueOnce(new Error("x"));
    pcmRead.mockImplementation(() => Promise.resolve(pair(a, a).buffer));
    await readSides("m");
    expect(foldOf("m")).toBe(0);
    await readSides("m");
    expect(foldOf("m")).toBeCloseTo(3.01, 2);
  });
});
