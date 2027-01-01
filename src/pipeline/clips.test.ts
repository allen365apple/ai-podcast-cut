// 最後更新：2026-12-31 08:19（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：開頭被剪掉、後半還在的破音也要列
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClipSpot } from "../api";

const scan = vi.fn<(path: string, parts?: { start_ms: number; end_ms: number; chain: { kind: string }[] }[]) => Promise<ClipSpot[][]>>();
vi.mock("../api", async (orig) => ({ ...(await orig<object>()), api: { clipScan: (...a: Parameters<typeof scan>) => scan(...a) } }));

import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { qcFor } from "./audioQc";
import { clipsOf, readClips, useClips } from "./clips";

const M = "m1";
const spot = (start_ms: number, tops = 5): ClipSpot => ({ start_ms, end_ms: start_ms + 50, tops });
const all = () => true;
const codec = (c: string) => useProject.setState({ media: [{ id: M, name: "a", path: "/a", probe: { duration_ms: 60_000, audio: { channels: 1, codec: c } }, analysis: "ready" }] as never });
const fx = (kind: string, startMs: number, endMs: number) => ({ id: `${kind}-${startMs}`, kind, startMs, endMs, params: { threshold: 10 } });
const setFx = (...list: ReturnType<typeof fx>[]) => useEdits.setState({ effects: { [M]: list } as never });
const kinds = () => clipsOf(M, all).findings.map((f) => `${f.kind}@${f.startMs}`);

beforeEach(() => {
  scan.mockReset();
  useClips.setState({ raw: {}, wet: {} });
  useEdits.setState({ effects: {} });
  codec("pcm_s16le");
  const quiet = new Float32Array(1200);
  useTranscript.setState({ local: { [M]: { version: 3, pps: 200, hopMs: 100, sampleRate: 48000, nBuckets: 12_000, nWin: 600, totalSamples: 2_880_000, durationMs: 60_000, mins: new Float32Array(12_000), maxs: new Float32Array(12_000), rmsU8: new Uint8Array(12_000), win: quiet, zx: null } } as never, byMedia: {} });
});

describe("破音", () => {
  it("還沒查完說還在查；查好列出位置和幾個波峰；查過的不重查", async () => {
    scan.mockResolvedValue([[spot(1000), spot(9000, 3)]]);
    expect(clipsOf(M, all)).toEqual({ state: "busy", findings: [] });
    await Promise.all([readClips(M), readClips(M)]);
    await readClips(M);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(clipsOf(M, all)).toEqual({ state: "ok", findings: [{ kind: "clipping", startMs: 1000, endMs: 1050, value: 5 }, { kind: "clipping", startMs: 9000, endMs: 9050, value: 3 }] });
  });

  it("剪掉的不列", async () => {
    scan.mockResolvedValue([[spot(1000), spot(9000)]]);
    await readClips(M);
    expect(clipsOf(M, (from) => from > 5000).findings.map((f) => f.startMs)).toEqual([9000]);
  });

  it("只剪掉破音的開頭，後半還在成品裡：照樣列", async () => {
    scan.mockResolvedValue([[{ start_ms: 1000, end_ms: 4000, tops: 40 }, spot(9000)]]);
    await readClips(M);
    const cut = (from: number, to: number) => {
      useEdits.setState({ timelines: { [M]: { autoJoin: true, tracks: [{ id: "main", kind: "main", clips: [{ id: "a", mediaId: M, inMs: 0, outMs: from, startMs: 0 }, { id: "b", mediaId: M, inMs: to, outMs: 60_000, startMs: from }] }] } } as never });
      return qcFor(M)!.all.filter((f) => f.kind === "clipping").map((f) => f.startMs);
    };
    expect(cut(900, 2000)).toEqual([1000, 9000]);
    expect(cut(3000, 5000)).toEqual([1000, 9000]);
    // 整處剪掉、剛好剪到它的邊邊，都不列
    expect(cut(1000, 4000)).toEqual([9000]);
  });

  it("加了修復的那幾處再查一次：修好的不列，還破的另外講；沒修的照舊", async () => {
    scan.mockResolvedValueOnce([[spot(1000), spot(5000), spot(9000)]]);
    await readClips(M);
    setFx(fx("declip", 900, 1150), fx("declip", 4900, 5150));
    // 還沒重查完：不說修好了
    expect(clipsOf(M, all).state).toBe("busy");
    expect(kinds()).toEqual(["clipping@9000"]);
    scan.mockResolvedValueOnce([[], [spot(5000, 2)]]);
    await readClips(M);
    expect(scan.mock.calls[1][1]!.map((p) => [p.start_ms, p.end_ms, p.chain.map((c) => c.kind)])).toEqual([[900, 1150, ["declip"]], [4900, 5150, ["declip"]]]);
    expect(clipsOf(M, all).state).toBe("ok");
    expect(kinds()).toEqual(["clip_left@5000", "clipping@9000"]);
    await readClips(M);
    expect(scan).toHaveBeenCalledTimes(2);
    // 復原修復：變回沒修，不用重查
    setFx();
    expect(kinds()).toEqual(["clipping@1000", "clipping@5000", "clipping@9000"]);
  });

  it("別的效果蓋著不算修過；跟修破音疊在一起就照輸出的順序一起算", async () => {
    scan.mockResolvedValue([[spot(1000)]]);
    setFx(fx("reverb", 0, 2000));
    await readClips(M);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(kinds()).toEqual(["clipping@1000"]);
    setFx(fx("reverb", 0, 2000), fx("declip", 900, 1150));
    await readClips(M);
    expect(scan.mock.calls[1][1]![0].chain.map((c) => c.kind)).toEqual(["declip", "reverb"]);
  });

  it("查不成照實說，下次再試；mp3、m4a 說查不準", async () => {
    scan.mockRejectedValueOnce(new Error("x"));
    await readClips(M);
    expect(clipsOf(M, all).state).toBe("fail");
    scan.mockResolvedValue([[]]);
    await readClips(M);
    expect(clipsOf(M, all).state).toBe("ok");
    codec("mp3");
    expect(clipsOf(M, all).state).toBe("unsure");
  });
});
