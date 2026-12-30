// 最後更新：2026-12-31 03:11（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：測縮短停頓：量得到、一次縮完、一次復原、吸氣留著、字幕不掉字
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn(), pause: vi.fn(), playRange: vi.fn() }));

import type { LocalAnalysis } from "../analysis/peaks";
import type { Transcript } from "../analysis/types";
import { buildCues } from "../analysis/captions";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { derivedOf, timelineOf } from "../tracks/current";
import { endOf } from "../tracks/model";
import { runTool, ToolError } from "./tools";

const M = "m1";
const run = (args: unknown = {}, name = "shorten_pauses") => runTool(M, name, args) as { text: string; edit?: boolean };
const undo = () => useEdits.getState().undo();
const past = () => useEdits.getState().past.length;

/** 每 5 毫秒一格的音量。say：[從, 到, 多大聲]，其他地方是房間的底噪。 */
function rec(ms: number, say: [number, number, number][], floor = -54): LocalAnalysis {
  const n = ms / 5;
  const rmsU8 = new Uint8Array(n).fill(Math.round(((floor + 60) / 60) * 255));
  for (const [a, b, db] of say) rmsU8.fill(Math.round(((db + 60) / 60) * 255), a / 5, b / 5);
  return { version: 3, pps: 200, hopMs: 100, sampleRate: 48000, nBuckets: n, nWin: 0, totalSamples: ms * 48, durationMs: ms, mins: new Int8Array(n), maxs: new Int8Array(n), rmsU8, win: new Float32Array(0), zx: null };
}
/** 三句話：第一句 0–4 秒，停 3 秒，第二句 7–12 秒，停 1.2 秒，第三句 13.2–20 秒。第三句前面 0.3 秒有吸氣。 */
const LOUD: [number, number, number][] = [[0, 4000, -14], [7000, 12_000, -14], [12_900, 13_200, -36], [13_200, 20_000, -14]];
const text = (spans: [string, number, number][]): Transcript => {
  const words = spans.map(([w, startMs, endMs], i) => ({ id: i, segId: i, startMs, endMs, text: w, norm: w, prob: 1 }));
  return { words, segments: [], vad: [], language: "zh", model: "", sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs, endsWithQuestion: false })), durationMs: 20_000 };
};
const PLAIN = text([["第一句", 0, 4000], ["第二句", 7000, 12_000], ["第三句", 13_200, 20_000]]);
const audio = (id: string, startMs: number, ms: number, kind = "audio") => ({ id: `t${id}`, kind, clips: [{ id, mediaId: "x", inMs: 0, outMs: ms, startMs }] });
const set = ({ say = LOUD, floor = -54, t = PLAIN, tracks = [] as unknown[], cut = [[0, 20_000]] as [number, number][] } = {}) => {
  let at = 0;
  const clips = cut.map(([a, b], i) => {
    const c = { id: `c${i}`, mediaId: M, inMs: a, outMs: b, startMs: at };
    at += b - a;
    return c;
  });
  useEdits.setState({ timelines: { [M]: { autoJoin: true, tracks: [{ id: "main", kind: "main", clips }, ...tracks] } } as never, effects: {}, markers: {}, sections: {}, stems: {}, sounds: {}, past: [], future: [] });
  useProject.setState({ activeMediaId: M, media: [{ id: M, name: "a.wav", path: "/a.wav", probe: { duration_ms: 20_000, audio: { channels: 1 } }, analysis: "ready" }] as never });
  useTranscript.setState({ byMedia: { [M]: t }, local: { [M]: rec(20_000, say, floor) } });
};
const kept = () => timelineOf(M).tracks[0].clips.map((c) => [c.inMs, c.outMs]);
const cues = () => buildCues({ words: useTranscript.getState().byMedia[M].words, sentences: useTranscript.getState().byMedia[M].sentences, keeps: derivedOf(M).keeps }).map((c) => c.text).join("");

describe("縮短停頓", () => {
  beforeEach(() => set());

  it("沒講秒數：1.5 秒以上的縮到 0.7 秒，前後相連，一次復原", () => {
    const was = JSON.stringify(timelineOf(M));
    const out = run();
    expect(out.edit).toBe(true);
    expect(out.text).toContain("縮短了 1 處停頓（停 1.5 秒以上才算），每一處都留 0.7 秒，總共少了 2.3 秒");
    expect(out.text).toContain("0:04 停了 3 秒");
    expect(derivedOf(M).outMs).toBe(17_700);
    expect(kept()).toEqual([[0, 4280], [6580, 20_000]]);
    expect(past()).toBe(1);
    undo();
    expect(JSON.stringify(timelineOf(M))).toBe(was);
  });

  it("照使用者講的秒數：超過 0.8 秒的都縮到 0.5 秒；吸氣留著", () => {
    const out = run({ over_seconds: 0.8, to_seconds: 0.5 });
    expect(out.text).toContain("縮短了 2 處");
    const clips = timelineOf(M).tracks[0].clips;
    expect(clips.every((c, i) => c.startMs === (i ? endOf(clips[i - 1]) : 0))).toBe(true);
    // 吸氣從 12.9 秒開始，它和前面 0.3 秒都沒有被剪到
    expect(kept()[2]).toEqual([12_600, 20_000]);
    expect(past()).toBe(1);
  });

  it("只列出來不剪；找不到的時候說清楚是用幾秒算的", () => {
    expect(run({ list_only: true, over_seconds: 1 }).edit).toBeUndefined();
    expect(past()).toBe(0);
    expect(() => run({ over_seconds: 5 })).toThrowError(/停 5 秒以上才算.*停 1 秒以上的有 1 處/);
    expect(() => run({ over_seconds: 0.2 })).toThrowError(/最短是 0.5 秒/);
    expect(() => run({ over_seconds: 1, to_seconds: 1 })).toThrowError(ToolError);
  });

  it("剪掉一句話之後前後接起來的停頓也算", () => {
    // 剪掉第二句：前面 1 秒＋後面 0.9 秒變成一個 1.9 秒
    set({ cut: [[0, 5000], [12_000, 20_000]] });
    run();
    expect(derivedOf(M).outMs).toBe(13_000 - 1200);
  });

  it("只縮某一段", () => {
    expect(() => run({ start: "0:08", end: "0:20" })).toThrowError(/沒有這麼長的停頓/);
    run({ start: "0:00", end: "0:06" });
    expect(derivedOf(M).outMs).toBe(17_700);
  });

  it("配樂鋪在下面照樣縮而且不會斷；停頓裡放了音效、別的錄音在講話就不動", () => {
    set({ tracks: [audio("bgm", 0, 18_000)] });
    run();
    expect(timelineOf(M).tracks[1].clips).toMatchObject([{ startMs: 0, outMs: 18_000 }]);
    set({ tracks: [audio("ding", 5000, 1200)] });
    expect(() => run()).toThrowError(/沒有這麼長的停頓/);
    set({ tracks: [audio("other", 3000, 12_000, "voice")] });
    expect(() => run()).toThrowError(/沒有這麼長的停頓/);
  });

  it("底噪大的房間也量得到", () => {
    set({ floor: -38 });
    run();
    expect(derivedOf(M).outMs).toBe(17_700);
  });

  it("辨識把字拖進停頓裡：縮完逐字稿和字幕都不掉字，復原連字的時間一起回去", () => {
    const t = text([["第一句", 0, 3900], ["然後", 3900, 6900], ["第二句", 7000, 12_000], ["第三句", 13_200, 20_000]]);
    // 「然後」真的只講到 4 秒，時間卻拖到 6.9 秒
    set({ t });
    run();
    expect(cues()).toContain("然後");
    expect(useTranscript.getState().byMedia[M].words[1]).toMatchObject({ startMs: 3900, endMs: 4280 });
    expect(useTranscript.getState().byMedia[M].sentences[1]).toMatchObject({ startMs: 3900, endMs: 4280 });
    expect(past()).toBe(1);
    undo();
    expect(useTranscript.getState().byMedia[M]).toEqual(t);
    useEdits.getState().redo();
    expect(useTranscript.getState().byMedia[M].words[1].endMs).toBe(4280);
  });

  it("逐字稿上有一整句在安靜的地方：可能是很小聲的話，不剪並講出來", () => {
    set({ t: text([["第一句", 0, 4000], ["小聲說", 5000, 6000], ["第二句", 7000, 12_000]]) });
    expect(() => run()).toThrowError(/另外 1 處很安靜.*0:04/s);
  });

  it("主軌鎖著、還沒分析完都講原因", () => {
    useEdits.setState((s) => ({ timelines: { [M]: { ...s.timelines[M], tracks: s.timelines[M].tracks.map((x) => ({ ...x, locked: true })) } } }));
    expect(() => run()).toThrowError(/鎖/);
    useTranscript.setState({ local: {} });
    expect(() => run()).toThrowError(/還沒分析完/);
  });

  it("檢查聲音用同一把尺，並說幾秒以上才算", () => {
    const say = run({}, "check_audio").text;
    expect(say).toContain("0:04 停了 3.0 秒");
    expect(say).toContain("1.5 秒以上才列");
  });
});
