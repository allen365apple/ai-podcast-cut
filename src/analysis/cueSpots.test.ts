// 最後更新：2027-01-02 05:26（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：加上「開頭還留著試音」的情況（內容都是編的）
import { describe, expect, it } from "vitest";
import { cueOf, removeCue, type CueMusic } from "../tracks/cues";
import { derive } from "../tracks/derive";
import { endOf, mainOf, type Clip, type Timeline } from "../tracks/model";
import { bestSpot, breakSpots, openingSpots, placeCue } from "./cueSpots";
import type { Transcript } from "./types";

const M = "m";
/** 每句 5 秒：說 4.4 秒、停 0.6 秒，一個字 0.4 秒。 */
function talk(lines: string[]): Transcript {
  const words: Transcript["words"] = [];
  const sentences = lines.map((line, i) => {
    const ids = Array.from({ length: 11 }, (_, k) => {
      const id = words.length;
      words.push({ id, segId: i, text: line[k] ?? "嗯", norm: "", startMs: i * 5000 + k * 400, endMs: i * 5000 + k * 400 + 400, prob: 1 });
      return id;
    });
    return { id: i, wordIds: ids, startMs: i * 5000, endMs: i * 5000 + 4400, endsWithQuestion: false };
  });
  return { words, sentences, segments: [], durationMs: lines.length * 5000, language: "zh" } as unknown as Transcript;
}
const N = 60;
const t = talk(Array.from({ length: N }, () => "今天天氣真的很好對不對"));
const clip = (id: string, a: number, b: number, startMs: number, extra: Partial<Clip> = {}): Clip => ({ id, mediaId: M, inMs: a, outMs: b, startMs, ...extra });
const tl = (clips: Clip[]): Timeline => ({ autoJoin: true, tracks: [{ id: "main", kind: "main", clips }] });
const whole = tl([clip("a", 0, N * 5000, 0)]);
const of = (x: Timeline, tr = t) => derive(x, M, N * 5000, tr.words);
const song: CueMusic = { mediaId: "s", inMs: 0, outMs: 14_000, gainDb: -6, name: "配樂" };
const pick = <T extends { score: number; atMs: number; endMs: number; title: string }>(l: T[]) => l[bestSpot(l as never)];

describe("開頭放哪裡", () => {
  it("最前面是從後面複製來的精華：放在精華跟正片中間", () => {
    const x = tl([clip("t", 100_000, 120_000, 0), clip("a", 0, N * 5000, 20_000)]);
    expect(pick(openingSpots(of(x), t, [], 0))).toMatchObject({ atMs: 20_000, at: "teaser" });
  });
  it("搬到最前面、取名叫精華的也算", () => {
    const x = tl([clip("t", 100_000, 120_000, 0, { name: "開頭精華" }), clip("a", 0, 100_000, 20_000), clip("b", 120_000, 300_000, 120_000)]);
    expect(pick(openingSpots(of(x), t, [], 0))).toMatchObject({ atMs: 20_000, at: "teaser" });
  });
  it("沒有精華放最前面；聽得出招呼就放在招呼前面", () => {
    expect(pick(openingSpots(of(whole), t, [], 0))).toMatchObject({ atMs: 0, at: "start" });
    const hi = talk(Array.from({ length: N }, (_, i) => (i === 5 ? "歡迎收聽我們的節目喔" : "今天天氣真的很好對不對")));
    expect(pick(openingSpots(of(whole, hi), hi, [], 0))).toMatchObject({ atMs: 25_000, at: "teaser" });
  });
  it("最前面還留著試音：放在試音後面，不說成精華；試音後面才是精華的放在精華後面", () => {
    const hi = talk(Array.from({ length: N }, (_, i) => (i === 5 ? "歡迎收聽我們的節目喔" : "今天天氣真的很好對不對")));
    const parts = (ms: number, next: string) => [{ startMs: 0, endMs: ms, title: "試音" }, { startMs: ms, endMs: 25_000 + ms, title: next }, { startMs: 25_000 + ms, endMs: 300_000, title: "聊天" }];
    const s = pick(openingSpots(of(whole, hi), hi, parts(25_000, "開場"), 0));
    expect(s).toMatchObject({ atMs: 25_000, title: "開場" });
    expect((s as { at?: string }).at).toBeUndefined();
    expect(pick(openingSpots(of(whole), t, parts(25_000, "開頭精華"), 0))).toMatchObject({ atMs: 50_000, at: "teaser" });
    expect(pick(openingSpots(of(whole, hi), hi, parts(10_000, "搶先聽"), 0))).toMatchObject({ atMs: 25_000, at: "teaser" });
  });
});

describe("中場放哪裡", () => {
  const parts = [0, 60_000, 130_000, 200_000, 290_000].map((ms, i, l) => ({ startMs: ms, endMs: l[i + 1] ?? 300_000, title: `第${i}段` }));
  it("最靠近中間的章節交界；頭尾不列", () => {
    const list = breakSpots(of(whole), t, parts, 0);
    expect(list.map((s) => s.atMs)).toEqual([60_000, 130_000, 200_000]);
    expect(pick(list).atMs).toBe(130_000);
  });
  it("大哉問優先，播放線在旁邊的更優先", () => {
    const named = parts.map((p, i) => (i === 3 ? { ...p, title: "大哉問：要選哪一個" } : p));
    expect(pick(breakSpots(of(whole), t, named, 0)).atMs).toBe(200_000);
    expect(pick(breakSpots(of(whole), t, named, 63_000)).atMs).toBe(60_000);
  });
  it("標題沒寫、換了話題才講「大哉問」也認得；章節沒分出來的那一句也列", () => {
    const say = talk(Array.from({ length: N }, (_, i) => (i === 41 ? "那今天的大哉問是什麼呢" : "今天天氣真的很好對不對")));
    expect(pick(breakSpots(of(whole, say), say, parts, 0)).atMs).toBe(200_000);
    const late = talk(Array.from({ length: N }, (_, i) => (i === 33 ? "那今天的大哉問是什麼呢" : "今天天氣真的很好對不對")));
    expect(breakSpots(of(whole, late), late, parts, 0).map((s) => s.atMs)).toContain(165_000);
  });
  it("交界落在字中間就挪到那個字旁邊", () => {
    const list = breakSpots(of(whole), t, [parts[0], { ...parts[2], startMs: 130_150 }], 0);
    expect(pick(list).atMs).toBe(130_000);
  });
  it("播放線停在別的地方也列得出來，但不搶第一個", () => {
    const list = breakSpots(of(whole), t, parts, 101_000);
    expect(list.find((s) => s.at === "playhead")?.atMs).toBe(100_000);
    expect(pick(list).atMs).toBe(130_000);
  });
  it("不放在剛放完開頭配樂的地方", () => {
    const x = placeCue(whole, "opening", openingSpots(of(whole), t, [], 0)[0], song, "配樂");
    const list = breakSpots(of(x), t, [{ startMs: 0, endMs: 20_000, title: "頭" }, { startMs: 20_000, endMs: 100_000, title: "大哉問" }, { startMs: 158_800, endMs: 300_000, title: "尾" }], 0);
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe("尾");
  });
  it("沒有章節、沒有逐字稿也有地方放", () => {
    expect(breakSpots(of(whole), t, [], 0).length).toBeGreaterThan(1);
    expect(breakSpots(of(whole), undefined, [], 0)).toHaveLength(1);
  });
});

describe("很短、沒有逐字稿的節目", () => {
  it.each([1500, 8000, 20_000])("%s 毫秒也放得下去、拿得掉", (len) => {
    const x = tl([clip("a", 0, len, 0)]);
    const d = derive(x, M, len, []);
    for (const [kind, spots] of [["opening", openingSpots(d, undefined, [], 0)], ["break", breakSpots(d, undefined, [], 0)]] as const) {
      const next = placeCue(x, kind, spots[bestSpot(spots)], song, "配樂");
      expect(cueOf(next, kind)!.clip.startMs).toBeGreaterThanOrEqual(0);
      expect(mainOf(removeCue(next, kind)).clips).toEqual(mainOf(x).clips);
    }
  });
});

describe("放下去", () => {
  it("還沒切開的地方切在停頓裡，不切到字", () => {
    const hi = talk(Array.from({ length: N }, (_, i) => (i === 5 ? "歡迎收聽我們的節目喔" : "今天天氣真的很好對不對")));
    const next = placeCue(whole, "opening", pick(openingSpots(of(whole, hi), hi, [], 0)), song, "配樂");
    const [a, b] = mainOf(next).clips;
    expect(a.outMs).toBe(b.inMs);
    expect(a.outMs).toBeGreaterThan(24_400);
    expect(a.outMs).toBeLessThan(25_000);
    expect(a.fadeOutMs).toBe(160);
    expect(cueOf(next, "opening")!.clip.startMs).toBeGreaterThanOrEqual(24_400);
    expect(b.startMs - endOf(a)).toBeGreaterThan(13_000);
  });
  it("中場不切錄音，原本沒有剪接的地方不加淡化", () => {
    const next = placeCue(whole, "break", { atMs: 130_000, endMs: 129_400, title: "", score: 0 }, song, "配樂");
    expect(mainOf(next).clips).toEqual(mainOf(whole).clips);
    expect(cueOf(next, "break")!.clip.startMs).toBe(128_500);
  });
});
