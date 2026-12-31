// 最後更新：2026-12-31 05:29（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：補：按鈕上的字和全名都找得到；每一列都有的要講哪一列才亮
import { beforeAll, describe, expect, it } from "vitest";
import { installCommands } from "../commands";
import { MENU_GROUPS, menuPaths } from "../commands/menuModel";
import { commandsIn } from "../commands/registry";
import { useProject } from "../store/project";
import { guideText, howTo, lineOf, match, onRow, type Spot } from "./screen";
import { NOT_FOR_AI } from "./moreTools";

const btn = (name: string, more: Partial<Spot> = {}): Spot => ({ key: `btn:media|${name}|${more.row ?? ""}`, name, area: "「媒體」那一塊（左上）", ...more });

describe("☰ 選單在哪裡", () => {
  beforeAll(() => {
    installCommands();
    useProject.setState({ activeMediaId: "m", media: [{ id: "m", path: "/x/a.wav", name: "a.wav", fingerprint: "", probe: null, analysis: "idle" }] } as never);
  });
  it("選單上的每一項都在對照裡，一項不少", () => {
    const want = MENU_GROUPS.flatMap((g) => commandsIn(g, "menu").flatMap((c) => (c.children ? c.children().map((k) => k.id) : [c.id])));
    expect(menuPaths().map((p) => p.id)).toEqual(want);
    expect(want.length).toBeGreaterThan(40);
  });
  it("存檔、另存、上架這些要人按的也在，走法跟畫面上一樣", () => {
    const at = (id: string) => menuPaths().find((p) => p.id === id);
    expect(at("file.save")).toMatchObject({ labels: ["檔案", "儲存專案"], steps: ["menu.file", "file.save"] });
    expect(at("file.saveAs")?.labels).toEqual(["檔案", "另存專案…"]);
    // 在選單上、但不給 AI 按的，每一個都講得出位置
    for (const id of NOT_FOR_AI.keys()) if (MENU_GROUPS.some((g) => commandsIn(g, "menu").some((c) => c.id === id && !c.children))) expect(at(id), id).toBeTruthy();
  });
});

describe("找一顆按鈕", () => {
  const list: Spot[] = [
    btn("從專案移除", { row: "叮一聲.mp3", hover: true, icon: "trash", tip: "檔案還在電腦上" }),
    btn("從專案移除", { row: "片頭音樂.mp3", hover: true, icon: "trash", tip: "檔案還在電腦上" }),
    { key: "cmd:file.save", name: "已自動暫存 · 儲存專案", area: "最上面那一列（左上）" },
    { key: "item:file.save", name: "儲存專案", area: "左上角的 ☰ 選單", path: "☰ → 檔案 → 儲存專案", keys: "⌘S" },
    { key: "menu:word|修正這個字…", name: "修正這個字…", area: "逐字稿的字上", path: "在逐字稿的字上按右鍵 → 修正這個字…" },
  ];
  it("名字、指令、走法都找得到；完全一樣的排前面", () => {
    expect(match(list, "儲存專案")[0].key).toBe("item:file.save");
    expect(match(list, "file.save").map((s) => s.key)).toEqual(["cmd:file.save", "item:file.save"]);
    expect(match(list, "修正這個字")[0].key).toContain("menu:word");
    expect(match(list, "☰ → 檔案 → 儲存專案")[0].key).toBe("item:file.save");
    expect(match(list, "從專案移除 片頭音樂.mp3")[0].row).toBe("片頭音樂.mp3");
    expect(match(list, "潛水艇")).toEqual([]);
  });
  it("按鈕上寫的字跟全名不一樣，兩個都找得到，講的是看得到的字", () => {
    const up: Spot = { key: "cmd:view.publish", name: "上架", full: "上架台", area: "最上面那一列（右上）" };
    expect(match([...list, up], "上架台")[0]).toBe(up);
    expect(match([...list, up], "上架")[0]).toBe(up);
    expect(lineOf(up)).toBe("上架（上架台）");
  });
  it("每一列都有的那顆：沒說哪一列就不亮，說了就亮那一列", () => {
    const hits = match(list, "從專案移除");
    expect(onRow(hits, "")).toEqual({ spot: null, rows: ["叮一聲.mp3", "片頭音樂.mp3"] });
    expect(onRow(hits, "片頭音樂").spot?.row).toBe("片頭音樂.mp3");
    expect(onRow(hits, "沒這個檔").spot).toBeNull();
    // 只有一列的、不分列的，不用問
    expect(onRow([hits[0]], "").spot).toBe(hits[0]);
    expect(onRow(match(list, "儲存專案"), "隨便").spot?.key).toBe("item:file.save");
  });
  it("講得出怎麼按：哪一列、要滑鼠移上去、快捷鍵", () => {
    expect(howTo(list[0])).toBe("「媒體」那一塊（左上） · 「叮一聲.mp3」那一列 · 滑鼠移到那一列上才會出現");
    expect(howTo(list[3])).toBe("☰ → 檔案 → 儲存專案 · ⌘S");
    expect(lineOf(list[0])).toContain("圖示 trash");
  });
  it("整份對照：一塊一塊列，每一列都有的併成一行；沒名字的看得出來", () => {
    const text = guideText([...list, btn("")]);
    expect(text.match(/從專案移除/g)).toHaveLength(1);
    expect(text).toContain("叮一聲.mp3、片頭音樂.mp3 每一列都有");
    expect(text).toContain("【逐字稿的字上】");
    expect(text).toContain("（沒有名字的按鈕）");
    const rows = guideText([btn("0:00 開場 0:09", { row: "開場" }), btn("0:09 營地 0:20", { row: "營地" }), btn("主要錄音", { row: "a.wav" })]);
    expect(rows.split("\n").slice(1)).toEqual(["點那一列〔開場、營地 每一列都有〕", "主要錄音〔a.wav 那一列〕"]);
  });
});
