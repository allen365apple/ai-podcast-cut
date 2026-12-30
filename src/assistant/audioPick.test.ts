// 最後更新：2026-12-31 03:16（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：測請 AI 加專案裡沒有的音效：打開選檔視窗，選好放到講好的位置
import { beforeEach, describe, expect, it, vi } from "vitest";

const picked = vi.hoisted(() => ({ list: [] as string[] }));
const said = vi.hoisted(() => ({ ok: vi.fn(), bad: vi.fn() }));
vi.mock("../api", () => ({ errMessage: String, api: { mediaProbe: async (path: string) => ({ path, fingerprint: "ding000000000000", duration_ms: 1200, audio: { channels: 2 } }) } }));
vi.mock("../ui", () => ({ toast: { error: said.bad, info: vi.fn(), success: said.ok, undo: vi.fn() }, uiConfirm: async () => true, pickOpenFiles: async () => picked.list, pickOpenFile: vi.fn(), pickSaveFile: vi.fn(), useUi: { getState: () => ({ pushToast: vi.fn() }) } }));
vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn(), pause: vi.fn(), playRange: vi.fn() }));

import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { timelineOf } from "../tracks/current";
import { EDIT_TOOLS } from "./editTools";

const M = "m1";
const add = (args: object) => EDIT_TOOLS.find((x) => x.name === "add_audio")!.run(M, args as never) as { text: string; edit?: boolean };
const done = () => new Promise((r) => setTimeout(r, 5));
const extra = () => timelineOf(M).tracks.slice(1).flatMap((x) => x.clips.map((c) => [c.mediaId, c.startMs]));

describe("請 AI 加專案裡沒有的音效", () => {
  beforeEach(() => {
    said.ok.mockClear();
    said.bad.mockClear();
    picked.list = ["/叮一聲.wav"];
    const words = [0, 1, 2].map((i) => ({ id: i, segId: 0, startMs: i * 2000, endMs: i * 2000 + 1500, text: "字", norm: "字", prob: 1 }));
    useTranscript.setState({ byMedia: { [M]: { words, segments: [], vad: [], language: "zh", model: "", sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs, endsWithQuestion: false })), durationMs: 6000 } }, local: {} });
    useEdits.setState({ timelines: { [M]: { autoJoin: true, tracks: [{ id: "main", kind: "main", clips: [{ id: "a", mediaId: M, inMs: 1500, outMs: 6000, startMs: 0 }] }] } } as never, effects: {}, markers: {}, sections: {}, stems: {}, sounds: {}, past: [], future: [] });
    useProject.setState({ activeMediaId: M, media: [{ id: M, name: "a.wav", path: "/a.wav", probe: { duration_ms: 6000 }, analysis: "ready" }] as never });
  });

  it("選好就放在那一句講完的地方，一筆復原", async () => {
    // 第 2 句在錄音的 2–3.5 秒，前面剪掉 1.5 秒，講完是成品的 2 秒
    const out = add({ pick: true, after_sentence: 2 });
    expect(out.edit).toBeUndefined();
    expect(extra()).toEqual([]);
    await done();
    expect(extra()).toEqual([["ding000000000000", 2000]]);
    expect(said.ok).toHaveBeenCalledOnce();
    expect(useEdits.getState().past).toHaveLength(1);
  });

  it("按取消：什麼都沒變，也不出聲", async () => {
    picked.list = [];
    add({ pick: true, at: "start" });
    await done();
    expect(extra()).toEqual([]);
    expect([said.ok.mock.calls.length, said.bad.mock.calls.length]).toEqual([0, 0]);
  });

  it("位置不對：當下就講，不會先打開視窗", () => {
    expect(() => add({ pick: true, after_sentence: 1 })).toThrowError(/已經剪掉了/);
    expect(() => add({ pick: true, at: "很後面" })).toThrowError(/m:ss/);
  });
});
