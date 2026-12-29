// 最後更新：2026-12-28 20:05（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：測試：章節面板在各種情況下列哪一份
import { describe, expect, it } from "vitest";
import type { Outline, ShownPart } from "../analysis/outline";
import type { Section } from "../tracks/sections";
import { shownChapters } from "./chapters";

const outline = (title: string, basis?: string): Outline => ({ transcript: "k", madeAt: "", ...(basis ? { basis } : {}), parts: [{ id: "p0", title, summary: "", from: 0, to: 3, points: [] }] });
const painted: Section[] = [{ id: "a", startMs: 0, endMs: 2000, color: 1, title: "" }];
const byColor: ShownPart[] = [{ id: "a", title: "塗的", summary: "", from: 0, to: 1, points: [] }];
const titles = (r: { parts: ShownPart[] }) => r.parts.map((p) => p.title);

describe("章節面板列哪一份", () => {
  it("沒塗顏色：只有 AI 自己分的，有哪份列哪份", () => {
    expect(shownChapters(outline("主"), null, [], "color", [])).toMatchObject({ view: "free", parts: [{ title: "主" }] });
    expect(titles(shownChapters(null, outline("留"), [], "color", []))).toEqual(["留"]);
    expect(shownChapters(null, null, [], "free", []).parts).toEqual([]);
  });

  it("塗了顏色、看照顏色：列塗的那幾段，用主要那份", () => {
    const main = outline("照顏色", "0-1");
    const r = shownChapters(main, outline("留"), painted, "color", byColor);
    expect(r).toMatchObject({ view: "color", outline: main });
    expect(titles(r)).toEqual(["塗的"]);
  });

  it("塗了顏色、看 AI 自己分：列留著的那份，原樣不套顏色", () => {
    const kept = outline("留");
    expect(shownChapters(outline("照顏色", "0-1"), kept, painted, "free", byColor)).toMatchObject({ view: "free", outline: kept, parts: [{ title: "留" }] });
  });

  it("旁邊沒留：主要那份本來就沒看顏色才算 AI 自己分的，照顏色分的不算", () => {
    expect(titles(shownChapters(outline("主"), null, painted, "free", byColor))).toEqual(["主"]);
    expect(shownChapters(outline("照顏色", "0-1"), null, painted, "free", byColor)).toMatchObject({ outline: null, parts: [] });
  });
});
