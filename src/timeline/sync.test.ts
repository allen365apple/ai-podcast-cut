// 最後更新：2026-12-29 16:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：剪掉、復原、搬動之後，入點、出點和選取在哪裡
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let at = 0;
vi.mock("../api", () => ({ api: {}, errMessage: String }));
vi.mock("../ui", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), undo: vi.fn() } }));
vi.mock("../engine/player", () => ({ heardMs: () => at, seek: (ms: number) => void (at = ms), seekSrc: vi.fn() }));

import type { Transcript } from "../analysis/types";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { hasMarks, markedRange, useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { editTimeline } from "../tracks/current";
import { cutRange } from "../tracks/ops";
import * as T from "./actions";
import { installTimelineSync } from "./sync";

const media = (id: string) => ({ id, name: id, path: `/${id}`, probe: { duration_ms: 60_000 } });
const TR = { words: [], sentences: [], vad: [], durationMs: 60_000 } as unknown as Transcript;
const s = useTimeline.getState;
const cut = (startMs: number, endMs: number) => (s().setRange({ startMs, endMs }), T.deleteSelected());
let off = () => {};

beforeEach(() => {
  useEdits.setState({ timelines: {}, effects: {}, markers: {}, sections: {}, past: [], future: [] });
  useProject.setState({ activeMediaId: "m", media: [media("m"), media("n")] as never });
  useTranscript.setState({ byMedia: { m: TR, n: TR } });
  off = installTimelineSync();
  s().markIn(20_000);
  s().markOut(30_000);
});
afterEach(() => off());

describe("入點、出點跟著剪輯走", () => {
  it("前面剪掉 5 秒（這個檔的第一刀）：兩個都往前 5 秒；復原就回去", () => {
    cut(5000, 10_000);
    expect(markedRange(60_000)).toEqual({ startMs: 15_000, endMs: 25_000 });
    useEdits.getState().undo();
    expect(markedRange(60_000)).toEqual({ startMs: 20_000, endMs: 30_000 });
  });

  it("後面剪掉不動；中間剪掉就變短；整段剪掉就沒有了", () => {
    cut(40_000, 50_000);
    expect(markedRange(60_000)).toEqual({ startMs: 20_000, endMs: 30_000 });
    cut(22_000, 25_000);
    expect(markedRange(60_000)).toEqual({ startMs: 20_000, endMs: 27_000 });
    cut(20_000, 27_000);
    expect(hasMarks()).toBe(false);
  });

  it("出點標在結尾：前面剪掉之後還是在結尾", () => {
    s().clearMarks();
    s().markIn(20_000);
    s().markOut(60_000);
    cut(5000, 10_000);
    expect(markedRange(55_000)).toEqual({ startMs: 15_000, endMs: 55_000 });
  });

  it("選著入點到出點時從別的地方剪：選取跟標記還是同一段", () => {
    s().clearMarks();
    s().markIn(20_000);
    s().markOut(60_000);
    editTimeline("m", "剪掉", (tl) => cutRange(tl, 5000, 10_000));
    expect([markedRange(55_000), s().range]).toEqual([{ startMs: 15_000, endMs: 55_000 }, { startMs: 15_000, endMs: 55_000 }]);
  });

  it("換一個檔案就清掉", () => {
    useProject.setState({ activeMediaId: "n" });
    expect(hasMarks()).toBe(false);
  });
});
