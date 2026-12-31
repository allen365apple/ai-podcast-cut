// 最後更新：2026-12-31 08:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：輸出視窗勾的逐段平衡跟這一集不同時，總音量照輸出的量
import { beforeEach, expect, it, vi } from "vitest";

const soundMeasure = vi.hoisted(() => vi.fn());
vi.mock("../api", () => ({ api: { soundMeasure, clientLog: async () => {} }, errMessage: String }));
vi.mock("./sides", async (orig) => ({ ...(await orig<object>()), readSides: async () => {} }));
vi.mock("../pipeline/clips", () => ({ readClips: async () => {} }));
vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn() }));

import type { SoundFit } from "../api";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useSound } from "../store/sound";
import { useTranscript } from "../store/transcript";
import { installSound, measureSoon } from "./live";
import { START } from "./spec";

const M = "m1";
const fit = (gain_db: number, lufs: number): SoundFit => ({ gain_db, lufs, true_peak: -2, limited_db: 0 });
/** 前半大聲、後半小聲：打開逐段平衡就會有起伏。 */
const rec = () => {
  const nWin = 600;
  const nBuckets = 12_000;
  const amp = (i: number, n: number) => 10 ** ((i < n / 2 ? -14 : -30) / 20);
  const win = new Float32Array(nWin * 2);
  for (let i = 0; i < nWin; i++) win[i * 2] = win[i * 2 + 1] = amp(i, nWin) ** 2;
  const maxs = Float32Array.from({ length: nBuckets }, (_, i) => amp(i, nBuckets));
  return { version: 3, pps: 200, hopMs: 100, sampleRate: 48000, nBuckets, nWin, totalSamples: 2_880_000, durationMs: 60_000, mins: maxs.map((v) => -v), maxs, rmsU8: Uint8Array.from({ length: nBuckets }, (_, i) => Math.round(((20 * Math.log10(amp(i, nBuckets)) + 60) / 60) * 255)), win, zx: null } as never;
};
const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const measure = async () => {
  measureSoon(0);
  await wait();
};

beforeEach(() => {
  useEdits.setState({ timelines: {}, effects: {}, markers: {}, sections: {}, sounds: { [M]: { ...START, gainDb: 4 } }, past: [], future: [] });
  useProject.setState({ activeMediaId: M, targetLufs: -14, media: [{ id: M, name: "a.wav", path: "/a.wav", probe: { duration_ms: 60_000, audio: { channels: 2 } }, analysis: "ready" }] as never });
});

it("還沒量完就復原：晚到的舊結果不會蓋掉現在的", async () => {
  soundMeasure.mockResolvedValueOnce(fit(4, -16));
  await measure();
  expect(useSound.getState().fits[M].lufs).toBe(-16);

  let late!: (f: SoundFit) => void;
  soundMeasure.mockReturnValueOnce(new Promise((r) => (late = r)));
  const before = useEdits.getState().sounds;
  useEdits.setState({ sounds: { [M]: { ...START, comp: { ...START.comp, on: true } } } });
  await measure();
  expect(useSound.getState().measuring).toBe(true);

  useEdits.setState({ sounds: before });
  await measure();
  expect(useSound.getState().measuring).toBe(false);
  late(fit(9.6, -14));
  await wait();
  expect(useSound.getState().fits[M]).toMatchObject({ gain_db: 4, lufs: -16 });
});

it("輸出視窗勾的逐段平衡跟這一集不同：照視窗裡勾的重量總音量，關掉就回來", async () => {
  useProject.setState({ leveling: false });
  useEdits.setState({ sounds: { [M]: START } });
  useTranscript.setState({ local: { [M]: rec() }, byMedia: {} });
  soundMeasure.mockImplementation(async (job: { sound: { level: unknown[] } }) => (job.sound.level.length ? fit(3, -14) : fit(9, -14)));
  const off = installSound(() => {});
  try {
    await wait(20);
    expect(useSound.getState().fits[M].gain_db).toBe(9);
    useSound.setState({ asExport: { leveling: true } });
    await wait(20);
    expect(useSound.getState().fits[M].gain_db).toBe(3);
    const asked = soundMeasure.mock.calls.length;
    useSound.setState({ asExport: null });
    await wait(20);
    expect(useSound.getState().fits[M].gain_db).toBe(9);
    // 量過的不重量
    expect(soundMeasure).toHaveBeenCalledTimes(asked);
  } finally {
    off();
  }
});
