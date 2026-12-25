// 最後更新：2026-12-26 07:02（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：測試：長句在換氣的地方分開
import { describe, expect, it } from "vitest";
import { normText, normalizeTranscript, type ServerTranscript } from "./normalize";

function seg(id: number, start: number, words: [string, number][], opts: Partial<ServerTranscript["segments"][number]> = {}) {
  let t = start;
  const ws = words.map(([w, d]) => {
    const s = t;
    t += d;
    return { start: s, end: t, word: w, probability: 0.9 };
  });
  return { id, start, end: t, text: words.map((x) => x[0]).join(""), words: ws, ...opts };
}

describe("normalize", () => {
  it("normText strips punctuation and lowercases", () => {
    expect(normText("那個，")).toBe("那個");
    expect(normText(" Like! ")).toBe("like");
    expect(normText("ＯＫ")).toBe("ok");
  });

  it("converts seconds to ms and assigns ids", () => {
    const tr = normalizeTranscript({
      duration_sec: 3.5,
      segments: [seg(0, 0.5, [["嗯，", 0.2], ["今天", 0.3]])],
      vad: [{ start: 0.4, end: 1.2 }],
    });
    expect(tr.durationMs).toBe(3500);
    expect(tr.words.map((w) => w.id)).toEqual([0, 1]);
    expect(tr.words[0]).toMatchObject({ startMs: 500, endMs: 700, norm: "嗯" });
    expect(tr.vad[0]).toEqual({ startMs: 400, endMs: 1200 });
    expect(tr.segments[0].wordIds).toEqual([0, 1]);
  });

  it("splits sentences on punctuation, long gaps and marks questions", () => {
    const tr = normalizeTranscript({
      duration_sec: 10,
      segments: [
        seg(0, 0, [["你", 0.2], ["好", 0.2], ["嗎？", 0.2]]),
        seg(1, 0.7, [["我", 0.2], ["很好。", 0.3]]),
        seg(2, 2.0, [["然後", 0.3], ["呢", 0.2]]),
      ],
    });
    expect(tr.sentences.length).toBe(3);
    expect(tr.sentences[0].endsWithQuestion).toBe(true);
    expect(tr.sentences[1].endsWithQuestion).toBe(false);
    expect(tr.sentences[2].wordIds).toEqual([5, 6]);
    expect(tr.sentences[2].endsWithQuestion).toBe(true);
  });

  it("keeps hallucination flag on segments", () => {
    const tr = normalizeTranscript({ duration_sec: 2, segments: [seg(0, 0, [["感謝觀看", 0.2]], { hallucination: true })] });
    expect(tr.segments[0].hallucination).toBe(true);
  });

  it("一路逗號的長句在換氣的地方分開，太短的不分", () => {
    const split = (words: [string, number][], starts?: number[]) => {
      const s = seg(0, 0, words);
      if (starts) s.words.forEach((w, i) => ((w.end = starts[i] + (w.end - w.start)), (w.start = starts[i])));
      const tr = normalizeTranscript({ duration_sec: 60, segments: [s], vad: [] });
      return tr.sentences.map((x) => x.wordIds.map((id) => tr.words[id].text).join(""));
    };
    // 八個字以上、逗號後停 0.3 秒 → 分；兩個字的「對，」不分
    expect(split([["對，", 0.3], ["我們今天要講的題目，", 2], ["其實很簡單", 1]], [0, 0.6, 2.9])).toEqual(["對，我們今天要講的題目，", "其實很簡單"]);
    // 沒有換氣：累積到夠長才分
    const run = split(Array.from({ length: 8 }, () => ["一二三四五六，", 1] as [string, number]));
    expect(run).toEqual(["一二三四五六，".repeat(4), "一二三四五六，".repeat(4)]);
  });
});
