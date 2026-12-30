// 最後更新：2026-12-31 04:08（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：測選檔：一個接一個、算 AI 做的、取消和停止都不放
import { beforeEach, describe, expect, it, vi } from "vitest";

const picked = vi.hoisted(() => ({ list: [] as string[], slow: async () => {} }));
const said = vi.hoisted(() => ({ ok: vi.fn(), bad: vi.fn(), busy: vi.fn() }));
vi.mock("../api", () => ({ errMessage: String, api: { mediaProbe: async (path: string) => ({ path, fingerprint: "ding000000000000", duration_ms: 1200, audio: { channels: 2 } }) } }));
vi.mock("../ui", () => ({ toast: { error: said.bad, info: vi.fn(), success: said.ok, undo: vi.fn() }, uiConfirm: async () => true, pickOpenFiles: async () => (await picked.slow(), picked.list), pickOpenFile: vi.fn(), pickSaveFile: vi.fn(), useUi: { getState: () => ({ pushToast: vi.fn() }) } }));
vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn(), pause: vi.fn(), playRange: vi.fn() }));

import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { timelineOf } from "../tracks/current";
import { EDIT_TOOLS } from "./editTools";
import { isMine } from "./kit";

const M = "m1";
const add = (args: object, stops: (() => void)[] = []) => {
  const x = EDIT_TOOLS.find((y) => y.name === "add_audio")!;
  return x.later!(M, args as never, { busy: said.busy, onStop: (fn: () => void) => stops.push(fn) } as never);
};
const extra = () => timelineOf(M).tracks.slice(1).flatMap((x) => x.clips.map((c) => [c.mediaId, c.startMs]));

describe("請 AI 加專案裡沒有的音效", () => {
  beforeEach(() => {
    said.busy.mockClear();
    picked.slow = async () => {};
    picked.list = ["/叮一聲.wav"];
    const words = [0, 1, 2].map((i) => ({ id: i, segId: 0, startMs: i * 2000, endMs: i * 2000 + 1500, text: "字", norm: "字", prob: 1 }));
    useTranscript.setState({ byMedia: { [M]: { words, segments: [], vad: [], language: "zh", model: "", sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs, endsWithQuestion: false })), durationMs: 6000 } }, local: {} });
    useEdits.setState({ timelines: { [M]: { autoJoin: true, tracks: [{ id: "main", kind: "main", clips: [{ id: "a", mediaId: M, inMs: 1500, outMs: 6000, startMs: 0 }] }] } } as never, effects: {}, markers: {}, sections: {}, stems: {}, sounds: {}, past: [], future: [] });
    useProject.setState({ activeMediaId: M, media: [{ id: M, name: "a.wav", path: "/a.wav", probe: { duration_ms: 6000 }, analysis: "ready" }] as never });
  });

  it("選好就放在那一句講完的地方，一筆復原，算 AI 做的", async () => {
    // 第 2 句在錄音的 2–3.5 秒，前面剪掉 1.5 秒，講完是成品的 2 秒
    const out = await add({ pick: true, after_sentence: 2, what: "叮一聲" });
    expect(said.busy).toHaveBeenCalledWith("等你選檔：叮一聲");
    expect(extra()).toEqual([["ding000000000000", 2000]]);
    const { past } = useEdits.getState();
    expect([out.edit, out.made, past.every(isMine)]).toEqual([true, past, true]);
    expect(past).toHaveLength(1);
  });

  it("一口氣要兩個檔：視窗一個接一個開，兩個都放好", async () => {
    let open = 0;
    let most = 0;
    picked.slow = async () => {
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 5));
      open--;
    };
    const all = await Promise.all([add({ pick: true, at: "start" }), add({ pick: true, after_sentence: 2 })]);
    expect(most).toBe(1);
    expect(all.map((x) => x.edit)).toEqual([true, true]);
    expect(extra().map((x) => x[1]).sort()).toEqual([0, 2000]);
  });

  it("按取消：什麼都沒變，講得出他沒選；後面的照樣開", async () => {
    picked.list = [];
    const out = await add({ pick: true, at: "start", what: "片頭音樂" });
    expect([out.edit, extra()]).toEqual([undefined, []]);
    expect(out.text).toContain("沒有選檔");
  });

  it("選到一半按了停止：選好也不放", async () => {
    const stops: (() => void)[] = [];
    picked.slow = async () => stops.forEach((fn) => fn());
    await add({ pick: true, at: "start" }, stops);
    expect(extra()).toEqual([]);
  });

  it("位置不對：當下就講，不會先打開視窗", async () => {
    await expect(add({ pick: true, after_sentence: 1 })).rejects.toThrowError(/已經剪掉了/);
    await expect(add({ pick: true, at: "很後面" })).rejects.toThrowError(/m:ss/);
  });
});
