// 最後更新：2026-12-30 14:06（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：測輸出時的字幕檔：時間對得上這次的成品、不蓋掉別人的字幕
import { beforeEach, describe, expect, it, vi } from "vitest";

const files = new Set<string>();
vi.mock("../api", () => ({
  api: {
    pathsExist: vi.fn(async (ps: string[]) => ps.map((p) => files.has(p))),
    writeTextFile: vi.fn(async (p: string) => void files.add(p)),
  },
  errMessage: String,
}));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), undo: vi.fn() } }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn() }));

import type { Transcript } from "../analysis/types";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { cutRanges } from "../timeline/actions";
import { timelineOf } from "../tracks/current";
import { buildRenderPlan } from "./render";
import { readSrt, rememberSrt, saveSrt, srtOf } from "./subtitles";

const M = "m1";
/** 每兩秒一句，第 n 句寫「第n句」。 */
const words = Array.from({ length: 10 }, (_, i) => ({ id: i, segId: i, text: `第${i}句`, norm: `第${i}句`, startMs: i * 2000 + 200, endMs: i * 2000 + 1600, prob: 1 }));
const tr = { words, sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs, endsWithQuestion: false })), segments: [], vad: [], language: "zh" } as unknown as Transcript;

const lines = (srt: string | null) => [...(srt ?? "").matchAll(/(\d\d:\d\d:\d\d,\d+) --> \S+\n(.+)/g)].map((m) => `${m[1]} ${m[2]}`);

beforeEach(() => {
  files.clear();
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  useEdits.setState(useEdits.getInitialState(), true);
  useProject.setState({ media: [{ id: M, name: "show.wav", path: "/rec/show.wav", fingerprint: "f", probe: { duration_ms: 20_000, channels: 1 } }] as never });
  useTranscript.setState({ byMedia: { [M]: tr }, local: {} });
});

describe("srtOf", () => {
  it("整集：剪掉的話不出現，後面的往前挪", () => {
    cutRanges(M, [{ startMs: 4000, endMs: 6000 }]);
    const got = lines(srtOf(M, null));
    expect(got).toHaveLength(9);
    expect(got[1]).toBe("00:00:02,200 第1句");
    expect(got[2]).toBe("00:00:04,200 第3句");
  });
  it("只輸出入點到出點：只有那一段、從 0 開始，長度跟聲音一樣", () => {
    cutRanges(M, [{ startMs: 4000, endMs: 6000 }]);
    const range = { startMs: 4000, endMs: 8000 };
    expect(lines(srtOf(M, range))).toEqual(["00:00:00,200 第3句", "00:00:02,200 第4句"]);
    expect(buildRenderPlan(M, { format: "mp3", outPath: "/o.mp3", leveling: false, targetLufs: -16, rangeMs: range })?.outMs).toBe(4000);
  });
  it("精華複製到最前面：開頭和原本的地方各出現一次", () => {
    const tl = timelineOf(M);
    const main = tl.tracks[0];
    const c = main.clips[0];
    const copy = { ...c, id: "teaser", inMs: 10_000, outMs: 12_000, startMs: 0 };
    useEdits.setState({ timelines: { [M]: { ...tl, tracks: [{ ...main, clips: [copy, { ...c, startMs: 2000 }] }, ...tl.tracks.slice(1)] } } });
    const got = lines(srtOf(M, null));
    expect(got[0]).toBe("00:00:00,200 第5句");
    expect(got[1]).toBe("00:00:02,200 第0句");
    expect(got[6]).toBe("00:00:12,200 第5句");
  });
  it("沒有逐字稿是 null；那一段沒有人說話是空的", () => {
    expect(srtOf(M, { startMs: 1700, endMs: 1900 })?.trim()).toBe("");
    useTranscript.setState({ byMedia: {} });
    expect(srtOf(M, null)).toBeNull();
  });
});

describe("saveSrt", () => {
  it("放在成品旁邊、同一個名字；再輸出一次蓋掉自己那一份", async () => {
    expect(await saveSrt("/out/第 3.5 集.mp3", "x")).toBe("/out/第 3.5 集.srt");
    expect(await saveSrt("/out/第 3.5 集.wav", "y")).toBe("/out/第 3.5 集.srt");
  });
  it("旁邊已經有別人的同名字幕：另外取名，之後也一直不碰它", async () => {
    files.add("/rec/show.srt");
    expect(await saveSrt("/rec/show.mp3", "x")).toBe("/rec/show_字幕.srt");
    expect(await saveSrt("/rec/show.mp3", "x")).toBe("/rec/show_字幕.srt");
  });
});

it("記得上次的選擇，沒選過就是要", () => {
  expect(readSrt()).toBe(true);
  rememberSrt(false);
  expect(readSrt()).toBe(false);
});
