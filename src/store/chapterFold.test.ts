// 最後更新：2026-12-28 21:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：章節預設全部收合，標題旁加全部收合／全部展開
import { beforeEach, describe, expect, it } from "vitest";
import { flipped, openChapters, useChapterFold } from "./chapterFold";

describe("章節的收合", () => {
  beforeEach(() => useChapterFold.setState({ open: {} }));

  it("預設全部收著", () => {
    expect(openChapters(useChapterFold.getState(), "a").size).toBe(0);
    expect(openChapters(useChapterFold.getState(), null).size).toBe(0);
  });

  it("點一下打開，再點一下收起來，不動到原本那份", () => {
    const none = new Set<string>();
    const one = flipped(none, "p1");
    expect([...one]).toEqual(["p1"]);
    expect(none.size).toBe(0);
    expect(flipped(one, "p1").size).toBe(0);
  });

  it("全部展開、全部收合只管這個檔案", () => {
    const s = useChapterFold.getState();
    s.setAll("a", ["p1", "p2"]);
    s.toggle("b", "x");
    expect([...openChapters(useChapterFold.getState(), "a")]).toEqual(["p1", "p2"]);
    s.setAll("a", []);
    expect(openChapters(useChapterFold.getState(), "a").size).toBe(0);
    expect([...openChapters(useChapterFold.getState(), "b")]).toEqual(["x"]);
  });

  it("重新分析後的新段落沒在開著的清單裡，所以是收著的", () => {
    useChapterFold.getState().setAll("a", ["old1"]);
    expect(openChapters(useChapterFold.getState(), "a").has("new1")).toBe(false);
  });
});
