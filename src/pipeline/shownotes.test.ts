// 最後更新：2026-12-30 14:09（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：測上架台讀的範圍跟輸出的成品一樣
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("../api", () => ({ api: {}, errMessage: String }));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), undo: vi.fn() }, useUi: { getState: () => ({ pushToast: vi.fn() }) } }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn() }));

import type { Transcript } from "../analysis/types";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { usePublish } from "../store/shownotes";
import { useTranscript } from "../store/transcript";
import { handoffOf } from "./shownotes";

const M = "m1";
const words = Array.from({ length: 10 }, (_, i) => ({ id: i, segId: i, text: `第${i}句`, norm: `第${i}句`, startMs: i * 2000 + 200, endMs: i * 2000 + 1600, prob: 1 }));
const tr = { words, sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs, endsWithQuestion: false })), segments: [], vad: [], language: "zh" } as unknown as Transcript;

beforeEach(() => {
  useEdits.setState(useEdits.getInitialState(), true);
  usePublish.setState({ byMedia: {} });
  useProject.setState({ media: [{ id: M, name: "show.wav", path: "/rec/show.wav", fingerprint: "f", probe: { duration_ms: 20_000, channels: 1 } }] as never });
  useTranscript.setState({ byMedia: { [M]: tr }, local: {} });
});

const output = { path: "/out/a.mp3", at: "", outMs: 20_000 };

it("以前記下來的成品沒有範圍：照舊讀整條時間軸", () => {
  usePublish.getState().load(M, { output });
  const hand = handoffOf(M);
  expect(hand?.outMs).toBe(20_000);
  expect(hand?.timed.text).toContain("第0句");
  expect(hand?.timed.text).toContain("第9句");
});

it("只輸出入點到出點：放在前面、後面的都不讀，時間從 0 開始", () => {
  const whole = handoffOf(M);
  usePublish.getState().setOutput(M, { ...output, range: { startMs: 4000, endMs: 16_000 } });
  const hand = handoffOf(M);
  expect(hand?.outMs).toBe(12_000);
  expect(hand?.timed.text).not.toContain("第1句");
  expect(hand?.timed.text).toContain("第2句");
  expect(hand?.timed.text).not.toContain("第8句");
  expect(hand?.timed.marks[0]).toBe(whole?.timed.marks[0]);
});

it("存進專案再打開，範圍還在", () => {
  const range = { startMs: 4000, endMs: 16_000 };
  usePublish.getState().load(M, JSON.parse(JSON.stringify({ output: { ...output, range } })));
  expect(handoffOf(M)?.outMs).toBe(12_000);
});
