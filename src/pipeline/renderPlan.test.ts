// 最後更新：2026-12-31 14:31（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：測試：小聲拉大到底時輸出和播放用同一條音量曲線
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api", () => ({ api: {}, errMessage: String }));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), undo: vi.fn() } }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn() }));

import type { Transcript } from "../analysis/types";
import { levelOf } from "../sound/live";
import { START, withRange } from "../sound/spec";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { commitMedia, cutRanges } from "../timeline/actions";
import { planMedia } from "../timeline/mediaPlan";
import { timelineOf } from "../tracks/current";
import { durationOf } from "../tracks/model";
import * as ops from "../tracks/ops";
import { buildRenderPlan, type RenderOptions } from "./render";

const M = "m1";

/** 把一個檔案放進時間軸並存起來，跟從媒體清單拖進來走同一條路。 */
function placeMedia(id: string, ms: number, track: string | null): void {
  const tl = timelineOf(M);
  const placed = planMedia(tl, { id, ms: 30_000 }, ms, track);
  if (placed) commitMedia(tl, placed);
}
const T = { words: [], sentences: [], vad: [{ startMs: 5000, endMs: 8000 }], durationMs: 60_000 } as unknown as Transcript;
const OPTS: RenderOptions = { format: "wav", outPath: "/o.wav", leveling: false, targetLufs: -14 };
const planOf = (over: Partial<RenderOptions> = {}) => buildRenderPlan(M, { ...OPTS, ...over })!;
const ms = (c: { src: number; out: number; len: number }) => [c.src / 48, c.out / 48, c.len / 48];
const media = (id: string, duration_ms: number) => ({ id, name: `${id}.wav`, path: `/${id}.wav`, probe: { duration_ms, audio: { channels: 2 } }, analysis: "ready" });

beforeEach(() => {
  useEdits.setState({ timelines: {}, effects: {}, markers: {}, sections: {}, sounds: {}, past: [], future: [] });
  useProject.setState({ activeMediaId: M, media: [media(M, 60_000), media("bgm", 30_000)] as never });
  useTranscript.setState({ byMedia: { [M]: T }, local: {} });
});

describe("輸出的混音清單", () => {
  it("沒剪過：整份錄音一段", () => {
    const b = planOf();
    expect(b.plan.clips.map(ms)).toEqual([[0, 0, 60_000]]);
    expect(b.plan).toMatchObject({ channels: 2, target_lufs: -14, format: "wav", out_path: "/o.wav" });
    expect(b.plan.sound).toEqual({ params: [], level: [] });
    expect(b.plan).not.toHaveProperty("gain_db");
    expect(b.plan).not.toHaveProperty("fx_regions");
  });

  it("剪掉一大塊：不自動加交叉淡化，兩邊只各多拿 10 毫秒防爆音，總長不變", () => {
    cutRanges(M, [{ startMs: 10_000, endMs: 15_000 }]);
    const b = planOf();
    expect(b.plan.clips.map(ms)).toEqual([[0, 0, 10_010], [14_990, 9_990, 45_010]]);
    expect(b.plan.clips[0].fade_out).toBe(960);
    expect(b.plan.clips[1].fade_in).toBe(960);
    expect(b.outMs).toBe(55_000);
  });

  it("只拿掉一兩個字：用很短的，不讓那個字又冒出來", () => {
    cutRanges(M, [{ startMs: 10_000, endMs: 10_500 }]);
    expect(planOf().plan.clips[0].fade_out).toBe(20 * 48);
  });

  it("只輸出一段：從 0 開始、長度對", () => {
    cutRanges(M, [{ startMs: 10_000, endMs: 15_000 }]);
    const b = planOf({ rangeMs: { startMs: 5000, endMs: 20_000 } });
    expect(b.outMs).toBe(15_000);
    expect(b.plan.clips.map(ms)).toEqual([[5000, 0, 5010], [14_990, 4990, 10_010]]);
    expect(planOf({ rangeMs: { startMs: 5000, endMs: 5000 } } as never)).toBeNull();
  });

  it("配樂：壓在說話底下、不算主錄音；只輸出配樂那幾條就不處理", () => {
    placeMedia("bgm", 0, null);
    useEdits.getState().commit(M, "x", { sound: { ...START, comp: { ...START.comp, on: true }, gainDb: 3 } });
    const { clips, sound, gain_db } = planOf().plan;
    const bed = clips.find((c) => c.bed)!;
    expect(bed).toMatchObject({ path: "/bgm.wav", gain_db: -18 });
    expect(bed.points).toContainEqual({ ms: 5000, db: -9 });
    expect([sound.params[3], gain_db]).toEqual([1, 3]);
    const only = planOf({ only: (t) => t.kind !== "main" });
    expect(only.plan.clips).toHaveLength(1);
    expect(only.plan.sound).toEqual({ params: [], level: [] });
    // 分軌沿用完整混音的總音量
    expect(planOf({ gainDb: 5 }).plan.gain_db).toBe(5);
  });

  it("另外加的錄音：一樣走人聲處理；降噪的樣本（第一個人聲片段）永遠是主錄音", () => {
    useEdits.getState().commit(M, "x", { sound: { ...START, comp: { ...START.comp, on: true } } });
    const add = (startMs: number) => useEdits.setState({ timelines: { [M]: { autoJoin: true, tracks: [{ id: "main", kind: "main", clips: [{ id: "a", mediaId: M, inMs: 0, outMs: 20_000, startMs: 10_000 }] }, { id: "v", kind: "voice", clips: [{ id: "b", mediaId: "bgm", inMs: 0, outMs: 5000, startMs }] }] } } });
    const list = (o: Partial<RenderOptions> = {}) => planOf(o).plan.clips.map((c) => [c.path, c.len / 48, c.bed]);
    // 排在後面：清單就是那兩段，沒有多的
    add(40_000);
    expect(list()).toEqual([["/m1.wav", 20_000, false], ["/bgm.wav", 5000, false]]);
    // 排在前面、只輸出它那一段、只輸出它那一條：前面多一個長度 0 的主錄音，長度不變
    const only = [["/m1.wav", 0, false], ["/bgm.wav", 5000, false]];
    expect(list({ rangeMs: { startMs: 35_000, endMs: 50_000 } })).toEqual(only);
    expect(list({ only: (t) => t.kind === "voice" })).toEqual(only);
    expect(planOf({ only: (t) => t.kind === "voice" }).plan.sound.params[3]).toBe(1);
    add(0);
    expect(list()).toEqual([["/m1.wav", 0, false], ["/bgm.wav", 5000, false], ["/m1.wav", 20_000, false]]);
    expect(planOf().plan.out_ms).toBe(30_000);
  });

  it("小聲拉大到底：輸出用的音量曲線跟播放的是同一條；只輸出一段就搬到從 0 開始", () => {
    const nBuckets = 12_000;
    // 一秒大聲一秒小聲
    const db = (i: number) => (Math.floor(i / 200) % 2 ? -36 : -20);
    const peak = Int8Array.from({ length: nBuckets }, (_, i) => Math.round(127 * 10 ** ((db(i) + 6) / 20)));
    const win = Float32Array.from({ length: 1800 }, () => -23);
    const a = { version: 3, pps: 200, hopMs: 100, sampleRate: 48_000, nBuckets, nWin: 600, totalSamples: 2_880_000, durationMs: 60_000, mins: peak.map((v) => -v), maxs: peak, rmsU8: Uint8Array.from({ length: nBuckets }, (_, i) => Math.round(((db(i) + 60) / 60) * 255)), win, zx: new Uint8Array(nBuckets).fill(72) };
    useTranscript.setState({ local: { [M]: a } });
    useEdits.setState({ sounds: { [M]: withRange(START, 3, 20) } });
    const line = buildRenderPlan(M, { ...OPTS, leveling: true })!.plan.sound!.level;
    expect(line.length).toBeGreaterThan(20);
    expect(line).toEqual(levelOf(M));
    const part = buildRenderPlan(M, { ...OPTS, leveling: true, rangeMs: { startMs: 5000, endMs: 9000 } })!.plan.sound!.level;
    expect(part).toEqual(line.map((p) => ({ ms: p.ms - 5000, db: p.db })));
    expect(buildRenderPlan(M, OPTS)!.plan.sound!.level).toEqual([]);
  });

  it("範圍效果跟著剪完的位置走；太短的列出來", () => {
    cutRanges(M, [{ startMs: 10_000, endMs: 15_000 }]);
    useEdits.getState().addEffects(M, [{ id: "a", kind: "denoise", startMs: 20_000, endMs: 22_000 }, { id: "b", kind: "dc", startMs: 30_000, endMs: 30_010 }], "x");
    const b = planOf();
    expect(b.plan.fx_regions).toEqual([{ out_start_ms: 15_000, out_end_ms: 17_000, chain: [{ kind: "denoise", nr_db: 12, nf_db: -50 }] }]);
    expect(b.droppedFx.map((e) => e.id)).toEqual(["b"]);
  });

  it("試聽可以換一份還沒套用的時間軸；全部靜音就沒有東西可以輸出", () => {
    const tl = timelineOf(M);
    expect(planOf({ timeline: ops.setClip(tl, ["c0"], { gainDb: -6 }) }).plan.clips[0].gain_db).toBe(-6);
    expect(planOf({ timeline: ops.setTrack(tl, "main", { muted: true }) }).plan.clips).toEqual([]);
  });

  it("結尾那一段靜音、或只輸出某幾條軌：成品長度還是整條時間軸", () => {
    cutRanges(M, [{ startMs: 10_000, endMs: 15_000 }]);
    const tl = timelineOf(M);
    const last = tl.tracks.find((t) => t.kind === "main")!.clips.slice(-1)[0];
    const muted = planOf({ timeline: ops.setClip(tl, [last.id], { muted: true }) });
    expect(muted.plan.clips).toHaveLength(1);
    expect([muted.plan.out_ms, muted.outMs]).toEqual([55_000, 55_000]);
    expect(planOf({ rangeMs: { startMs: 5000, endMs: 20_000 } }).plan.out_ms).toBe(15_000);
    placeMedia("bgm", 0, null);
    expect(planOf({ only: (t) => t.kind !== "main" }).plan.out_ms).toBe(planOf().plan.out_ms);
  });

  it("隨機剪很多刀：片段依序、不超出來源、混完的長度等於時間軸", () => {
    let s = 7;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 40; round++) {
      useEdits.setState({ timelines: {} });
      const cuts: { startMs: number; endMs: number }[] = [];
      for (let at = 500 + r() * 3000; at < 55_000; ) {
        const len = r() < 0.3 ? 150 + r() * 400 : 800 + r() * 4000;
        cuts.push({ startMs: at, endMs: Math.min(59_000, at + len) });
        at += len + 100 + r() * 5000;
      }
      cutRanges(M, cuts);
      const b = planOf();
      expect(Math.max(...b.plan.clips.map((c) => c.out + c.len)) / 48).toBe(durationOf(timelineOf(M)));
      b.plan.clips.forEach((c, i) => {
        expect(c.src).toBeGreaterThanOrEqual(0);
        expect((c.src + c.len) / 48).toBeLessThanOrEqual(60_000);
        expect(c.fade_in + c.fade_out).toBeLessThanOrEqual(c.len);
        const p = b.plan.clips[i - 1];
        if (p) expect(p.out + p.len - c.out).toBe(Math.max(p.fade_out, 0));
      });
    }
  });
});
