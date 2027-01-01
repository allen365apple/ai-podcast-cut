// 最後更新：2027-01-02 05:05（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：AI 加、移、拿掉配樂（節目內容是編的）
import { beforeEach, describe, expect, it, vi } from "vitest";

const built = vi.hoisted(() => ({ ok: true }));
vi.mock("../api", () => ({
  errMessage: String,
  api: {
    showMusic: async (kind: string) => (built.ok ? `/music/${kind}.mp3` : Promise.reject(new Error("沒有這個指令"))),
    mediaProbe: async (path: string) => ({ path, fingerprint: `${path.slice(7, 12)}00000000000`, duration_ms: 14_000, audio: { channels: 2 } }),
    soundMeasure: async () => ({ lufs: -15, gain_db: 0, true_peak: 0, limited_db: 0 }),
    pathsExist: async (x: string[]) => x.map(() => true),
  },
}));
vi.mock("../pipeline/waveform", () => ({ ensureLocalAnalysis: async () => ({}) }));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), undo: vi.fn() }, uiConfirm: async () => true, pickOpenFiles: async () => [], pickOpenFile: async () => null, pickSaveFile: vi.fn(), useUi: { getState: () => ({ pushToast: vi.fn() }) } }));
vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn(), pause: vi.fn(), playRange: vi.fn() }));

import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { timelineOf } from "../tracks/current";
import { cueOf } from "../tracks/cues";
import { CUE_TOOL } from "./cueTools";

const M = "m1";
const go = (args: object) => CUE_TOOL.later!(M, args as never, {} as never);
const at = (kind: "opening" | "break") => cueOf(timelineOf(M), kind)?.clip.startMs;
const main = () => timelineOf(M).tracks[0].clips.map((c) => c.startMs);

describe("請 AI 放節目的配樂", () => {
  beforeEach(() => {
    built.ok = true;
    const words = Array.from({ length: 60 }, (_, i) => ({ id: i, segId: 0, startMs: i * 5000, endMs: i * 5000 + 4000, text: "字", norm: "字", prob: 1 }));
    useTranscript.setState({ byMedia: { [M]: { words, segments: [], vad: [], language: "zh", model: "", sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs, endsWithQuestion: false })), durationMs: 300_000 } }, local: {} });
    const clip = (id: string, inMs: number, outMs: number, startMs: number) => ({ id, mediaId: M, inMs, outMs, startMs });
    useEdits.setState({ timelines: { [M]: { autoJoin: true, tracks: [{ id: "main", kind: "main", clips: [clip("t", 100_000, 120_000, 0), clip("a", 0, 300_000, 20_000)] }] } } as never, effects: {}, markers: {}, sections: {}, stems: {}, sounds: {}, past: [], future: [] });
    useProject.setState({ activeMediaId: M, media: [{ id: M, name: "a.wav", path: "/a.wav", probe: { duration_ms: 300_000 }, analysis: "ready" }] as never });
  });

  it("開頭：一次加好、一筆復原全退", async () => {
    const out = await go({ kind: "opening" });
    expect([out.edit, out.made?.length]).toEqual([true, 1]);
    // 精華最後一句 19 秒講完，停頓有一秒：音樂蓋過停頓
    expect(at("opening")).toBe(19_050);
    expect(main()[1]).toBeGreaterThan(32_000);
    useEdits.getState().undo();
    expect([at("opening"), main()]).toEqual([undefined, [0, 20_000]]);
  });

  it("中場：指定哪一句前面；再講一次就是換位置；拿掉", async () => {
    await go({ kind: "break", before_sentence: 31 });
    expect(at("break")).toBe(170_000 - 1500);
    await expect(go({ kind: "break" })).rejects.toThrow(/已經有中場配樂/);
    await go({ kind: "break", action: "move", before_sentence: 41 });
    expect(at("break")).toBe(220_000 - 1500);
    expect(timelineOf(M).tracks.slice(1).flatMap((t) => t.clips)).toHaveLength(1);
    await go({ kind: "break", action: "remove" });
    expect(at("break")).toBeUndefined();
  });

  it("只是看可以放哪裡，不會動到剪輯", async () => {
    const out = await go({ kind: "break", action: "list" });
    expect(out.text).toContain("最適合");
    expect(useEdits.getState().past).toHaveLength(0);
  });

  it("主程式沒有附音樂：請他自己按，不會自己跳選檔", async () => {
    built.ok = false;
    await expect(go({ kind: "opening" })).rejects.toThrow(/自己選一首/);
    expect(useEdits.getState().past).toHaveLength(0);
  });
});
