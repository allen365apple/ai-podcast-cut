// 最後更新：2026-12-31 05:21（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：「帶我去」排在回答最下面
import { describe, expect, it } from "vitest";
import { newTimeline, type Clip, type Timeline } from "../tracks/model";
import { bubblesOf, itemsOf, madeUp, shorter, type Step } from "./bubbles";
import { changedSpots } from "./preview";
import type { Part } from "./record";

const said = (text: string) => bubblesOf(text).map((x) => x.map((k) => k.raw.trim()).join("｜"));
const text = (t: string): Part => ({ kind: "text", text: t });
const look = (label: string): Part => ({ kind: "step", label, ok: true });
const edit = (label: string): Part => ({ kind: "step", label, ok: true, edit: true });
const kinds = (parts: Part[], live = false) => itemsOf(parts, live).map((x) => (x.kind === "say" ? x.tokens.map((k) => k.raw.trim()).join("｜") : x.kind === "steps" ? `查${x.steps.length}${x.live ? "…" : ""}` : x.kind === "changes" ? `改${x.edits.length}` : x.kind));

describe("拆成泡泡", () => {
  it("一個段落一則；段落裡換行不拆", () => {
    expect(said("好了，短了 26 秒\n\n拿掉重複的\n和閒聊\n\n可以聽聽看")).toEqual(["好了，短了 26 秒", "拿掉重複的\n和閒聊", "可以聽聽看"]);
  });
  it("清單、表格不拆開，前面那句「：」跟著它；小標跟著下面那一段", () => {
    expect(said("有這幾個：\n\n- 甲\n- 乙\n\n要剪嗎")).toEqual(["有這幾個：｜- 甲\n- 乙", "要剪嗎"]);
    expect(said("**先看：**\n\n| a | b |\n|---|---|\n| 1 | 2 |")).toHaveLength(1);
    expect(said("## 重點\n\n第一段\n\n---\n\n第二段")).toEqual(["## 重點｜第一段", "第二段"]);
  });
  it("「帶我去」講完才出現，排在最下面；同一個地方不列兩次", () => {
    const spot = (key: string): Part => ({ kind: "spot", key, name: key, where: "" });
    const parts = [spot("甲"), text("在左上角"), spot("甲"), spot("乙")];
    expect(kinds(parts)).toEqual(["在左上角", "spots"]);
    expect(itemsOf(parts, false).slice(-1)[0]).toMatchObject({ spots: [{ key: "甲" }, { key: "乙" }] });
    expect(kinds([...parts, text("還在講")], true)).not.toContain("spots");
  });
  it("一個字都不漏", () => {
    const full = "開頭\n\n1. 一\n\n2. 二\n\n> 引用\n\n```\na\n\nb\n```\n\n結尾 <b>x</b>";
    expect(said(full).join("").replace(/[\s｜]/g, "")).toBe(full.replace(/\s/g, ""));
  });
  it("還在打：寫完的段落先出現，寫到一半的不出現；清單整份寫完才出現", () => {
    expect(kinds([text("第一段")], true)).toEqual([]);
    expect(kinds([text("第一段\n\n第")], true)).toEqual(["第一段"]);
    expect(kinds([text("第一段\n\n")], true)).toEqual(["第一段"]);
    expect(kinds([text("有這些：\n\n")], true)).toEqual([]);
    expect(kinds([text("有這些：\n\n- 甲\n\n")], true)).toEqual([]);
    expect(kinds([text("第一段\n\n第")])).toEqual(["第一段", "第"]);
    // 後面已經開始查別的了：這段話就是講完了
    expect(kinds([text("我先看看"), look("讀逐字稿")], true)).toEqual(["我先看看", "查1…"]);
  });
});

describe("長段在句號切開", () => {
  const cut = (text: string) => bubblesOf(text).flatMap(shorter).map((x) => x.map((k) => k.raw).join(""));
  const A = "兩個精華選擇都列好了，我最推忘記帶營釘的那一段，因為它的前後都接得起來，也很好笑。";
  const B = "另一個是營地要選離家近的，比較短，適合拿來當輕鬆的開場，後面也不用再剪。";
  it("長的切開、短的不動；接回去一字不差", () => {
    expect(cut("好了。短了 26 秒。")).toEqual(["好了。短了 26 秒。"]);
    expect(cut(`${A}${B}`)).toEqual([A, B]);
    const long = `${A}**重點。**${B}真的！？\n${A}（看這裡。還有 [連結。](https://a.b)）${B}`;
    expect(cut(long).length).toBeGreaterThan(2);
    expect(cut(long).join("")).toBe(long);
  });
  it("引號、括號裡的句號不切；太短的尾巴跟著前一則；沒有句號就整段", () => {
    const quote = `他說「${A}${B}」就這樣`;
    expect(cut(quote)).toEqual([quote]);
    expect(cut(`${A}${B}好。`)).toEqual([A, `${B}好。`]);
    expect(cut("很長".repeat(60))).toHaveLength(1);
  });
  it("清單、表格不切；「：」那一句跟著清單", () => {
    const list = `${A}${B}有這幾個可以選：\n\n- ${A}${B}\n- 乙`;
    const got = bubblesOf(list).flatMap(shorter);
    expect(got).toHaveLength(1);
  });
});

describe("沒查成的後來有沒有補回來", () => {
  const s = (tool: string, ok: boolean): Step => ({ kind: "step", label: tool, ok, tool });
  it("同一件事做成了、或換個方式查到了，就算補回來", () => {
    const [bad, good, cutBad] = [s("find_text", false), s("read_transcript", true), s("cut_sentences", false)];
    expect(madeUp(bad, [bad, good])).toBe(true);
    expect(madeUp(bad, [good, bad])).toBe(false);
    expect(madeUp(cutBad, [cutBad, good])).toBe(false);
    expect(madeUp(cutBad, [cutBad, s("cut_sentences", true)])).toBe(true);
    expect(madeUp(good, [good, good])).toBe(false);
  });
});

describe("查資料、改剪輯的位置", () => {
  it("連在一起的查資料算一組，開始講話就算查完", () => {
    expect(kinds([look("a"), look("b")], true)).toEqual(["查2…"]);
    expect(kinds([look("a"), look("b"), text("好")], true)).toEqual(["查2"]);
    expect(kinds([look("a"), text("嗯"), look("b"), text("好")])).toEqual(["查1", "嗯", "查1", "好"]);
  });
  it("整則只有一張小卡，放在最後一次動手的地方", () => {
    expect(kinds([look("a"), edit("剪 1"), look("b"), edit("剪 2"), text("好了")])).toEqual(["查2", "改2", "好了"]);
    expect(kinds([edit("剪 1"), text("先剪一段"), look("b"), edit("剪 2"), text("好了")])).toEqual(["先剪一段", "查1", "改2", "好了"]);
    expect(kinds([edit("剪 1"), look("b"), text("好了")])).toEqual(["改1", "查1", "好了"]);
  });
});

describe("試聽播哪幾段", () => {
  const clip = (inMs: number, outMs: number, startMs: number, more: Partial<Clip> = {}): Clip => ({ id: `${inMs}-${startMs}`, mediaId: "m", inMs, outMs, startMs, ...more });
  const tl = (...clips: Clip[]): Timeline => ({ ...newTimeline("m", 60_000), tracks: [{ id: "main", kind: "main", clips }] });
  const whole = tl(clip(0, 60_000, 0));
  const cut = tl(clip(0, 20_000, 0), clip(25_000, 60_000, 20_000));

  it("剪掉：聽接起來的地方；放回來：聽接回去的地方", () => {
    expect(changedSpots(whole, cut, 55_000)).toEqual([{ startMs: 18_000, endMs: 23_000 }]);
    expect(changedSpots(cut, whole, 60_000)).toEqual([{ startMs: 18_000, endMs: 23_000 }]);
  });
  it("剪了兩段：兩個接點各一段；靠很近就併成一段", () => {
    const two = tl(clip(0, 10_000, 0), clip(12_000, 40_000, 10_000), clip(41_000, 60_000, 38_000));
    expect(changedSpots(whole, two, 57_000).map((r) => r.startMs)).toEqual([8000, 36_000]);
    const near = tl(clip(0, 10_000, 0), clip(12_000, 14_000, 10_000), clip(15_000, 60_000, 12_000));
    expect(changedSpots(whole, near, 57_000)).toEqual([{ startMs: 8000, endMs: 15_000 }]);
  });
  it("複製到最前面：從頭聽", () => {
    expect(changedSpots(whole, tl(clip(30_000, 40_000, 0), clip(0, 60_000, 10_000)), 70_000)[0].startMs).toBe(0);
  });
  it("聽不出差別的（切一刀、改名、換顏色、沒動）就沒有", () => {
    expect(changedSpots(whole, tl(clip(0, 20_000, 0, { name: "開場", color: 3 }), clip(20_000, 60_000, 20_000)), 60_000)).toEqual([]);
    expect(changedSpots(cut, cut, 55_000)).toEqual([]);
  });
  it("調某一段的音量：從那一段開始", () => {
    expect(changedSpots(whole, tl(clip(0, 20_000, 0), clip(20_000, 30_000, 20_000, { gainDb: 3 }), clip(30_000, 60_000, 30_000)), 60_000)[0].startMs).toBe(18_000);
  });
});
