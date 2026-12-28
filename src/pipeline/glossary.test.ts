// 最後更新：2026-12-29 01:15（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：照詞表改字、接著改、改回去的測試（名字都是編的）
import { beforeEach, describe, expect, it } from "vitest";
import { findFixes } from "../analysis/glossary";
import { normText } from "../analysis/normalize";
import type { Transcript } from "../analysis/types";
import { useProject } from "../store/project";
import { DEFAULT_SETTINGS, useSettings } from "../store/settings";
import { useTranscript } from "../store/transcript";
import { fixFresh, fixNow, glossary, revertable, revertRun, useGlossaryRun } from "./glossary";

const tr = (...lines: string[][]): Transcript => {
  let id = 0;
  let ms = 0;
  const words: Transcript["words"] = [];
  const sentences: Transcript["sentences"] = [];
  const segments: Transcript["segments"] = [];
  lines.forEach((line, s) => {
    const ids = line.map((text) => {
      words.push({ id, segId: s, text, norm: normText(text), startMs: ms, endMs: ms + 200, prob: 1 });
      ms += 250;
      return id++;
    });
    sentences.push({ id: s, wordIds: ids, startMs: words[ids[0]].startMs, endMs: words[ids[ids.length - 1]].endMs, endsWithQuestion: false });
    segments.push({ id: s, startMs: 0, endMs: 0, text: line.join(""), avgLogprob: 0, noSpeechProb: 0, compressionRatio: 1, hallucination: false, wordIds: ids });
  });
  return { words, segments, sentences, vad: [], durationMs: ms, language: "zh", model: "" };
};
const texts = (t: Transcript) => t.sentences.map((s) => s.wordIds.map((i) => t.words[i].text).join(""));
const M = "m1";
const now = () => useTranscript.getState().byMedia[M];

beforeEach(() => {
  useSettings.setState({ s: { ...DEFAULT_SETTINGS, hotwords: "林小芳,阿土伯", corrections: "林小芳 = 林曉方\n阿土伯 = 土伯?" } });
  useGlossaryRun.setState({ runs: {} });
  useTranscript.setState({ byMedia: {} });
  useProject.setState({ dirty: false });
});

describe("辨識完照詞表改", () => {
  it("確定的直接改，要看上下文的只算數量", () => {
    const raw = tr(["林", "曉", "方", "來", "了"], ["土", "伯", "也", "來"]);
    const r = fixFresh(M, raw);
    expect(texts(r.transcript)).toEqual(["林小芳來了", "土伯也來"]);
    expect([r.changed, r.asks]).toEqual([1, 1]);
    // 原本那一份沒被動到，留著給「改回去」
    expect(texts(raw)[0]).toBe("林曉方來了");
  });

  it("詞表是空的、或沒有東西要改，就原樣回去", () => {
    const raw = tr(["今", "天", "好"]);
    const r = fixFresh(M, raw);
    expect(r.transcript).toBe(raw);
    expect(useGlossaryRun.getState().runs[M]).toBeUndefined();
  });
});

describe("改回去", () => {
  it("剛改完可以改回去，改回去之後就沒有這一次了", () => {
    const raw = tr(["林", "曉", "方", "來", "了"]);
    const r = fixFresh(M, raw);
    useTranscript.getState().setTranscript(M, r.transcript);
    expect(revertable(M, now())?.count).toBe(1);
    expect(revertRun(M)).toBe(true);
    expect(now()).toBe(raw);
    expect(revertRun(M)).toBe(false);
  });

  it("之後逐字稿又被動過，就不給改回去（不然會蓋掉後來改的）", () => {
    const r = fixFresh(M, tr(["林", "曉", "方", "來", "了"]));
    useTranscript.getState().setTranscript(M, { ...r.transcript });
    expect(revertable(M, now())).toBeNull();
    expect(revertRun(M)).toBe(false);
  });
});

describe("在開著的逐字稿上改", () => {
  it("一處一處接著改，改回去一次回到最早那一份", () => {
    const raw = tr(["林", "曉", "方", "來", "了"], ["土", "伯", "也", "來"]);
    const r = fixFresh(M, raw);
    useTranscript.getState().setTranscript(M, r.transcript);
    const asks = findFixes(now(), glossary());
    expect(asks.map((f) => f.wrong)).toEqual(["土伯"]);
    expect(useProject.getState().dirty).toBe(false);
    expect(fixNow(M, asks)).toBe(1);
    expect(texts(now())).toEqual(["林小芳來了", "阿土伯也來"]);
    expect(useProject.getState().dirty).toBe(true);
    expect(revertable(M, now())?.count).toBe(2);
    revertRun(M);
    expect(now()).toBe(raw);
  });
});
