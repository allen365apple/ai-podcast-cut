// 最後更新：2026-12-30 13:59（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：錄音區的另一條錄音在說話時，配樂也會變小聲
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("../api", () => ({ api: {}, errMessage: String }));
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import type { Track } from "../tracks/model";
import { mixInputOf } from "./input";

const M = "m";
const load = (more: Track[]) => useEdits.setState({ timelines: { [M]: { autoJoin: true, tracks: [{ id: "main", kind: "main", clips: [{ id: "a", mediaId: M, inMs: 0, outMs: 60_000, startMs: 0 }] }, ...more, { id: "bed", kind: "audio", duck: true, clips: [{ id: "b", mediaId: "bgm", inMs: 0, outMs: 30_000, startMs: 0 }] }] } } });
const call = (kind: "voice" | "audio", extra: Partial<Track> = {}): Track => ({ id: "call", kind, clips: [{ id: "c", mediaId: "phone", inMs: 0, outMs: 5000, startMs: 20_000 }], ...extra });
const voice = () => mixInputOf(M).voice;

beforeEach(() => {
  useProject.setState({ activeMediaId: M, media: [{ id: M, probe: { duration_ms: 60_000 } }, { id: "bgm", probe: { duration_ms: 30_000 } }, { id: "phone", probe: { duration_ms: 5000 } }] as never });
});

it("沒有逐字稿的錄音：整段都算在說話；靜音的、放在音效配樂區的不算", () => {
  load([call("voice")]);
  expect(voice()).toEqual([{ startMs: 20_000, endMs: 25_000 }]);
  load([call("voice", { muted: true })]);
  expect(voice()).toEqual([]);
  load([call("audio")]);
  expect(voice()).toEqual([]);
});
