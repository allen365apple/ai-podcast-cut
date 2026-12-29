// 最後更新：2026-12-28 14:31（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：晚到的響度結果不會蓋掉現在的
import { beforeEach, expect, it, vi } from "vitest";

const soundMeasure = vi.hoisted(() => vi.fn());
vi.mock("../api", () => ({ api: { soundMeasure, clientLog: async () => {} }, errMessage: String }));
vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn() }));

import type { SoundFit } from "../api";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useSound } from "../store/sound";
import { measureSoon } from "./live";
import { START } from "./spec";

const M = "m1";
const fit = (gain_db: number, lufs: number): SoundFit => ({ gain_db, lufs, true_peak: -2, limited_db: 0 });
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
