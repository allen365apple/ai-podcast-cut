// 最後更新：2026-12-28 19:57（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：測試：AI 自己分的那份章節也存得進去、讀得回來
// 專案檔的往返最怕安靜地掉東西：存檔看起來成功、下次開起來少了配樂或標記，而且沒有任何錯誤。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeOutline } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { START } from "../sound/spec";
import { useEdits } from "../store/edits";
import { useOutline } from "../store/outline";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { timelineOf } from "../tracks/current";
import type { Timeline } from "../tracks/model";
import { enrichAnalysis, restoreEdits, type StoredAnalysis } from "./persist";

const M = "m1";
const words = Array.from({ length: 4 }, (_, i) => ({ id: i, startMs: i * 1000, endMs: i * 1000 + 800, text: "字", prob: 1 }));
const T = { words, sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs })), durationMs: 4000 } as unknown as Transcript;

const TL: Timeline = {
  autoJoin: false,
  tracks: [
    { id: "main", kind: "main", clips: [{ id: "a", mediaId: M, inMs: 0, outMs: 1000, startMs: 0 }, { id: "b", mediaId: M, inMs: 2000, outMs: 4000, startMs: 1500, gainDb: -3, join: { base: { startMs: 1200, endMs: 2000 }, reason: "順" } }] },
    { id: "t1", kind: "audio", name: "配樂", duck: true, gainDb: -6, clips: [{ id: "c", mediaId: "bgm", inMs: 0, outMs: 3000, startMs: 0, fadeInMs: 500, fadeOutMs: 800 }] },
  ],
};
const save = () => JSON.parse(JSON.stringify(enrichAnalysis({})[M])) as StoredAnalysis;

beforeEach(() => {
  useEdits.setState({ timelines: {}, effects: {}, markers: {}, sections: {}, sounds: {}, past: [], future: [] });
  useProject.setState({ media: [{ id: M, name: "a.wav", path: "/a.wav", probe: { duration_ms: 10_000 } }] as never, activeMediaId: null, analysis: {} });
  useTranscript.setState({ byMedia: {} });
  useOutline.setState({ byMedia: {} });
});

describe("存檔與讀回", () => {
  it("軌道、片段、效果、標記原樣回來", () => {
    const effects = [{ id: "fx1", kind: "denoise" as const, startMs: 1000, endMs: 2000, params: { nrDb: 12 } }];
    useEdits.getState().commit(M, "x", { timeline: TL, effects });
    const id = useEdits.getState().addMarker(M, 1234);
    useEdits.getState().updateMarker(M, id, { title: "笑場", note: "補音效", color: 2 });
    const { markers } = useEdits.getState();
    const rec = save();
    useEdits.getState().clear(M);
    restoreEdits(M, rec);
    const s = useEdits.getState();
    expect(s.timelines[M]).toEqual(TL);
    expect(s.effects[M]).toEqual(effects);
    expect(s.markers[M]).toEqual(markers[M]);
    expect(s.past).toEqual([]);
  });

  it("沒有逐字稿、只放了標記也存得下來；空的欄位不寫", () => {
    restoreEdits(M, undefined);
    useEdits.getState().addMarker(M, 1000);
    const rec = save();
    expect(rec.markers).toHaveLength(1);
    expect(Object.keys(rec)).toEqual(["markers"]);
  });

  it("復原到還沒剪過：存檔裡的時間軸也要拿掉", () => {
    restoreEdits(M, { timeline: TL });
    useEdits.setState({ timelines: {} });
    expect(enrichAnalysis({ [M]: { timeline: TL } as StoredAnalysis })).toEqual({});
    expect(enrichAnalysis({ [M]: { timeline: TL, transcript: T } as StoredAnalysis })).toEqual({ [M]: { transcript: T } });
  });

  it("還沒開過的檔案：原有的內容一個字都不動", () => {
    const rec = { timeline: TL, markers: [{ id: "k", ms: 1, title: "" }] } as StoredAnalysis;
    expect(enrichAnalysis({ other: rec }).other).toEqual(rec);
  });

  it("壞掉的條目略過並留下紀錄，其他照用", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    restoreEdits(M, { timeline: { ...TL, tracks: [{ ...TL.tracks[0], clips: [...TL.tracks[0].clips, { id: "x", mediaId: M, inMs: 5, outMs: 1, startMs: 0 }] }, TL.tracks[1]] } });
    expect(useEdits.getState().timelines[M]).toEqual(TL);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe("舊的專案檔", () => {
  const at = "2026-01-01T00:00:00.000Z";
  const c = (id: string, source: string, startMs: number, endMs: number) => ({ id, kind: "manual", startMs, endMs, wordIds: [], reason: "", score: 1, source, sentenceId: -1 });
  const old = {
    transcript: T,
    candidates: [c("u", "user", 2000, 3000), c("r", "rule", 5000, 6000), c("off", "user", 7000, 8000)],
    decisions: { u: { state: "accepted", origin: "user", at }, r: { state: "accepted", origin: "user", at }, off: { state: "rejected", origin: "user", at } },
    splits: [{ id: "s", ms: 9000 }],
    effects: [{ id: "g", kind: "mute", startMs: 9000, endMs: 10_000 }, { id: "d", kind: "denoise", startMs: 0, endMs: 1000 }],
    markers: [{ id: "k", ms: 500, kind: "chapter", title: "開場" }],
  } as unknown as StoredAnalysis;
  const spans = () => timelineOf(M).tracks[0].clips.map((x) => [x.inMs, x.outMs, x.startMs, !!x.muted]);

  it("打開時轉成片段：自己剪的、切的、靜音的都在，規則挑的贅字不算", () => {
    restoreEdits(M, old);
    expect(spans()).toEqual([[0, 2000, 0, false], [3000, 9000, 2000, false], [9000, 10_000, 8000, true]]);
    expect(useEdits.getState().effects[M].map((e) => e.id)).toEqual(["d"]);
    expect(useEdits.getState().markers[M]).toEqual([{ id: "k", ms: 500, title: "開場" }]);
  });

  it("存檔後舊的那份留在 v1；時間軸不見了還能從它轉回來", () => {
    restoreEdits(M, old);
    const rec = JSON.parse(JSON.stringify(enrichAnalysis({ [M]: old })[M])) as StoredAnalysis;
    expect(rec.v1?.candidates).toEqual(old.candidates);
    expect(rec).not.toHaveProperty("candidates");
    expect(rec).not.toHaveProperty("splits");
    const before = spans();
    restoreEdits(M, { ...rec, timeline: undefined });
    expect(spans()).toEqual(before);
    // 再存一次，v1 還是最早那一份
    expect((enrichAnalysis({ [M]: rec })[M] as StoredAnalysis).v1).toEqual(rec.v1);
  });
});

it("章節存得進去也讀得回來；換過逐字稿的不寫、不讀", () => {
  const outline = normalizeOutline({ parts: [{ title: "前", summary: "", from: 0, points: [{ title: "試音", chat: true, from: 0 }] }, { title: "後", summary: "", from: 2, points: [] }] }, T, { madeAt: "2026-01-01T00:00:00.000Z" })!;
  useTranscript.setState({ byMedia: { [M]: T } });
  useOutline.setState({ byMedia: { [M]: outline } });
  const stored = save();
  useOutline.setState({ byMedia: {} });
  restoreEdits(M, stored);
  expect(useOutline.getState().byMedia[M]).toEqual(outline);

  // 塗了顏色之後另外留著的「AI 自己分的」也一起存、一起讀
  useOutline.setState({ byMedia: { [M]: outline }, free: { [M]: outline } });
  const both = save();
  expect(both.outlineFree).toEqual(outline);
  useOutline.setState({ byMedia: {}, free: {} });
  restoreEdits(M, both);
  expect(useOutline.getState().free[M]).toEqual(outline);
  restoreEdits(M, stored);
  expect(useOutline.getState().free[M]).toBeUndefined();

  const other = { ...T, sentences: T.sentences.slice(0, 3) };
  restoreEdits(M, { ...stored, transcript: other });
  expect(useOutline.getState().byMedia[M]).toBeUndefined();
  useTranscript.setState({ byMedia: { [M]: other } });
  useOutline.setState({ byMedia: { [M]: outline } });
  expect(save().outline).toBeUndefined();
});

it("塗的章節存得進去也讀得回來；壞掉的略過、重疊的排開", () => {
  const good = [{ id: "a", startMs: 0, endMs: 3000, color: 2, title: "自介" }, { id: "b", startMs: 3000, endMs: 9000, color: 5, title: "" }];
  restoreEdits(M, { sections: good } as StoredAnalysis);
  expect(save()?.sections).toEqual(good);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  restoreEdits(M, { sections: [{ id: "a", startMs: 5000, endMs: 9000, color: -1 }, { startMs: 0, endMs: 6000, color: 1 }, { id: "x", startMs: 9, endMs: Number.NaN }, null] } as unknown as StoredAnalysis);
  expect(useEdits.getState().sections[M].map((s) => [s.startMs, s.endMs, s.color, s.title])).toEqual([[0, 6000, 1, ""], [6000, 9000, 0, ""]]);
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
  useEdits.setState({ sections: { [M]: [] } });
  expect(enrichAnalysis({})[M]).toBeUndefined();
});

describe("聲音設定", () => {
  it("存得進去也讀得回來，也能復原", () => {
    const sound = { ...START, comp: { ...START.comp, on: true, threshold: -20 }, gainDb: 2.5 };
    restoreEdits(M, undefined);
    useEdits.getState().commit(M, "聲音", { sound }, false);
    const rec = save();
    useEdits.getState().undo();
    expect(useEdits.getState().sounds[M]).toBeUndefined();
    useEdits.getState().clear(M);
    restoreEdits(M, rec);
    expect(useEdits.getState().sounds[M]).toEqual(sound);
  });

  it("舊版的修聲搬進來；存檔後只剩新的那一份", () => {
    restoreEdits(M, { cleanup: { rumbleHz: 80, denoiseDb: 12, noiseFloorDb: -50, deessAmount: 0 } });
    expect(useEdits.getState().sounds[M]).toMatchObject({ denoise: { on: true, db: 12, rumbleHz: 80, deess: 0 }, comp: { on: false }, eq: { on: false }, gainDb: null });
    expect(Object.keys(save())).toEqual(["sound"]);
    useEdits.getState().clear(M);
    restoreEdits(M, { cleanup: { rumbleHz: 0, denoiseDb: 0, noiseFloorDb: -60, deessAmount: 0 } });
    expect(useEdits.getState().sounds[M]).toBeUndefined();
  });
});
