// 最後更新：2026-12-31 02:04（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：測忽大忽小照這次輸出的處理算，輸出視窗、AI、試聽都一致
// @ts-expect-error 沒有裝 node 的型別，只有這個測試要讀檔
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn() }));

import type { LocalAnalysis } from "../analysis/peaks";
import { spotMs } from "../analysis/preflight";
import { SOUND_TOOLS } from "../assistant/soundTools";
import { rackFor } from "../sound/live";
import { loadCore } from "../sound/rack";
import { START } from "../sound/spec";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useSound } from "../store/sound";
import { useTranscript } from "../store/transcript";
import { derivedOf } from "../tracks/current";
import { qcFor } from "./audioQc";

const M = "m1";
/** 60 秒：前 30 秒大聲、後 30 秒小 24 dB。 */
function rec(): LocalAnalysis {
  const [nBuckets, nWin] = [12_000, 600];
  const db = (i: number, n: number) => (i < n / 2 ? -12 : -36);
  const maxs = Int8Array.from({ length: nBuckets }, (_, i) => Math.round(127 * 10 ** ((db(i, nBuckets) + 10) / 20)));
  const win = Float32Array.from({ length: nWin * 3 }, (_, i) => db(Math.floor(i / 3), nWin));
  return { version: 3, pps: 200, hopMs: 100, sampleRate: 48000, nBuckets, nWin, totalSamples: 2_880_000, durationMs: 60_000, mins: maxs.map((v) => -v), maxs, rmsU8: Uint8Array.from({ length: nBuckets }, (_, i) => Math.round(((db(i, nBuckets) + 60) / 60) * 255)), win, zx: null };
}
/** 在 30 秒切開：同一段裡一次最多只補 3 dB，切開了才各補各的。 */
const split = { autoJoin: true, tracks: [{ id: "main", kind: "main", clips: [0, 30_000].map((ms, i) => ({ id: `c${i}`, mediaId: M, inMs: ms, outMs: ms + 30_000, startMs: ms })) }] };
const jumps = (o?: Parameters<typeof qcFor>[1]) => qcFor(M, o)!.all.filter((f) => f.kind === "level_jump");
const media = (id: string, path: string) => ({ id, name: path, path, probe: { duration_ms: 60_000, audio: { channels: 1 } }, analysis: "ready" });
const ask = async () => ((await SOUND_TOOLS.find((x) => x.name === "check_audio")!.run(M, {})) as { text: string }).text;

beforeEach(() => {
  useEdits.setState({ timelines: { [M]: split } as never, effects: {}, markers: {}, sections: {}, stems: {}, sounds: {}, past: [], future: [] });
  useProject.setState({ activeMediaId: M, targetLufs: -20, leveling: false, media: [media(M, "/a.wav")] as never });
  useTranscript.setState({ local: { [M]: rec() }, byMedia: {} });
  useSound.setState({ dry: false, asExport: null });
});

describe("忽大忽小", () => {
  it("沒開逐段平衡就列出來，位置在落差那裡；開了就平了，不列", () => {
    const list = jumps();
    expect(list).toHaveLength(1);
    expect(list[0].value).toBeLessThan(-8);
    expect(Math.abs(spotMs(derivedOf(M), list[0]) - 30_000)).toBeLessThan(3000);
    expect(jumps({ leveling: true })).toEqual([]);
  });
  it("逐段平衡補不完的，照實列出來", () => {
    useEdits.setState({ timelines: {} });
    expect(jumps({ leveling: true })).toHaveLength(1);
  });
  it("視窗裡沒給的照專案；改壓縮器也跟著變", () => {
    useProject.setState({ leveling: true });
    expect(jumps()).toEqual([]);
    expect(jumps({ leveling: false })).toHaveLength(1);
    useEdits.setState({ sounds: { [M]: { ...START, comp: { ...START.comp, on: true, threshold: -40, ratio: 8 } } } });
    expect(jumps({ leveling: false })).toEqual([]);
  });
  it("什麼都沒變就不重算", () => {
    expect(qcFor(M)).toBe(qcFor(M));
  });
  it("AI 查到的跟輸出視窗一樣", async () => {
    expect(await ask()).toContain("調過之後音量還是突然變小");
    useProject.setState({ leveling: true });
    expect(await ask()).toContain("沒有破音、忽大忽小或太長的空白");
  });
  it("有別的錄音還沒分析完：不說沒問題", async () => {
    useProject.setState({ media: [media(M, "/a.wav"), media("mic", "/mic.wav")] as never });
    useEdits.setState({ stems: { [M]: { list: [{ id: "ch1", mediaId: "mic" }] } } as never });
    expect(qcFor(M)).toMatchObject({ levels: false, all: [] });
    expect(await ask()).toContain("忽大忽小還沒查");
  });
});

it("輸出視窗開著：試聽照視窗裡勾的，不管「處理前」；關掉就回到原本的", async () => {
  await loadCore(readFileSync("src/sound/sound.wasm"));
  useSound.setState({ dry: true });
  expect(rackFor(M)).toMatchObject({ params: [], level: [] });
  useSound.setState({ asExport: { leveling: true } });
  expect(rackFor(M)!.level.length).toBeGreaterThan(1);
  useSound.setState({ asExport: { leveling: false } });
  expect(rackFor(M)).toMatchObject({ level: [] });
  expect(rackFor(M)!.params.length).toBeGreaterThan(0);
  useSound.setState({ asExport: null });
  expect(rackFor(M)).toMatchObject({ params: [], level: [] });
});
