// 最後更新：2026-12-28 22:58（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：AI 工具的測試
import { beforeEach, describe, expect, it } from "vitest";
import { normalizeOutline } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { chapterize } from "../pipeline/chapterize";
import { useEdits } from "../store/edits";
import { useOutline } from "../store/outline";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { derivedOf, timelineOf } from "../tracks/current";
import { runTool, sentenceAt, ToolError, TOOLS } from "./tools";

const M = "m1";
const WORDS = ["大家好", "今天", "來聊", "貓", "還有", "狗", "然後", "報稅", "最後", "再見"];
/** 十句，一句一秒（講 0.8 秒），每一句一個字。 */
const tr = (): Transcript => {
  const words = WORDS.map((text, i) => ({ id: i, segId: 0, startMs: i * 1000, endMs: i * 1000 + 800, text, norm: text, prob: 1 }));
  return { words, segments: [], vad: [], language: "zh", model: "", sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs, endsWithQuestion: false })), durationMs: 10_000 };
};
const run = (name: string, args: unknown = {}) => runTool(M, name, args);
const fails = (name: string, args: unknown, why: RegExp) => {
  const past = useEdits.getState().past.length;
  expect(() => run(name, args)).toThrowError(why);
  expect(() => run(name, args)).toThrowError(ToolError);
  expect(useEdits.getState().past.length).toBe(past);
};
const chapters = (froms: number[]) => chapterize(M, normalizeOutline({ parts: froms.map((from, i) => ({ title: `第${i + 1}段`, summary: "", from, points: [] })) }, tr())!);
const names = () => run("get_state").text.split("\n").filter((l) => /^\d+\. /.test(l));

describe("AI 的剪輯工具", () => {
  beforeEach(() => {
    useOutline.setState({ byMedia: {}, free: {}, view: {}, past: {} });
    useEdits.setState({ past: [], future: [] });
    useEdits.getState().load(M, {});
    useEdits.getState().clear(M);
    useTranscript.setState({ byMedia: { [M]: tr() } });
    useProject.setState({ activeMediaId: M, media: [{ id: M, path: "/x/a.wav", name: "a.wav", fingerprint: "", probe: null, analysis: "idle" }] } as never);
  });

  it("每個工具的名字、說明、參數格式都有", () => {
    expect(TOOLS.map((x) => x.name)).toEqual(["get_state", "read_transcript", "find_text", "seek", "cut_sentences", "restore_sentences", "cut_text", "set_chapters", "add_marker", "undo_last"]);
    for (const x of TOOLS) expect(x.description.length > 10 && (x.inputSchema as { type: string }).type === "object").toBe(true);
  });

  it("讀逐字稿：一行一句帶編號，剪掉的有記號", () => {
    run("cut_sentences", { ranges: [{ from: 3, to: 4 }] });
    const text = run("read_transcript", { from: 2, to: 5 }).text;
    expect(text.split("\n")).toEqual(["[0:02]", "2 來聊", "3 ✂ 貓", "4 ✂ 還有", "5 狗"]);
  });

  it("逐字稿太長會分段，告訴它從哪裡接", () => {
    const r = run("read_transcript");
    expect(r.text).toContain("9 再見");
    expect(r.label).toContain("0");
  });

  it("剪掉幾段是一筆復原，成品變短", () => {
    const past = useEdits.getState().past.length;
    const out = run("cut_sentences", { ranges: [{ from: 1, to: 2 }, { from: 7, to: 7 }] });
    expect(out.edit).toBe(true);
    expect(out.text).toContain("第 1–2、7 句");
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(derivedOf(M).outMs).toBeLessThan(7500);
    useEdits.getState().undo();
    expect(derivedOf(M).outMs).toBe(10_000);
  });

  it("已經剪掉的再剪、編號超出範圍、頭尾顛倒：講原因，不留下復原紀錄", () => {
    run("cut_sentences", { ranges: [{ from: 1, to: 2 }] });
    fails("cut_sentences", { ranges: [{ from: 1, to: 2 }] }, /本來就已經剪掉/);
    fails("cut_sentences", { ranges: [{ from: 3, to: 99 }] }, /0 到 9/);
    fails("cut_sentences", { ranges: [{ from: 5, to: 3 }] }, /不能比 from/);
    fails("cut_sentences", {}, /ranges/);
    fails("沒有這個", {}, /能用的只有/);
  });

  it("主軌鎖住的時候講是鎖住了", () => {
    const tl = timelineOf(M);
    useEdits.getState().load(M, { timeline: { ...tl, tracks: [{ ...tl.tracks[0], locked: true }, ...tl.tracks.slice(1)] } });
    fails("cut_sentences", { ranges: [{ from: 1, to: 2 }] }, /鎖住/);
  });

  it("放回好幾段也是一筆復原", () => {
    run("cut_sentences", { ranges: [{ from: 1, to: 2 }, { from: 7, to: 7 }] });
    const past = useEdits.getState().past.length;
    const out = run("restore_sentences", { ranges: [{ from: 1, to: 2 }, { from: 7, to: 7 }] });
    expect(out.text).toContain("放回了第 1–2、7 句");
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(derivedOf(M).outMs).toBe(10_000);
    useEdits.getState().undo();
    expect(derivedOf(M).outMs).toBeLessThan(7500);
    fails("restore_sentences", { ranges: [{ from: 5, to: 5 }] }, /沒有被剪掉/);
  });

  it("只剪一句裡的幾個字；找不到就把那一句唸給它", () => {
    fails("cut_text", { sentence: 3, text: "狗" }, /這一句是：「貓」/);
    const out = run("cut_text", { sentence: 3, text: "貓" });
    expect(out.edit).toBe(true);
    expect(derivedOf(M).cuts).toHaveLength(1);
  });

  it("找字：回第幾句", () => {
    expect(run("find_text", { query: "報稅" }).text).toContain("7 [0:07] 報稅");
    expect(run("find_text", { query: "不存在的" }).text).toContain("找不到");
  });

  it("沒有章節時從頭設定：時間軸切開上色，一筆復原", () => {
    const past = useEdits.getState().past.length;
    const out = run("set_chapters", { chapters: [{ from: 0, title: "開場" }, { from: 3, title: "寵物" }, { from: 7, title: "報稅" }] });
    expect(out.edit).toBe(true);
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(useEdits.getState().sections[M]).toHaveLength(3);
    expect(timelineOf(M).tracks[0].clips).toHaveLength(3);
    expect(names().map((l) => l.replace(/，.*：/, " "))).toEqual(["1. 第 0–2 句 「開場」", "2. 第 3–6 句 「寵物」", "3. 第 7–9 句 「報稅」"]);
  });

  it("合併：拿掉中間的 from，沒改到的段落顏色不變，合起來是一個片段", () => {
    chapters([0, 3, 5, 7]);
    const before = useEdits.getState().sections[M];
    run("set_chapters", { chapters: [{ from: 0, title: "第1段" }, { from: 3, title: "寵物" }, { from: 7, title: "第4段" }] });
    const now = useEdits.getState().sections[M];
    expect(now).toHaveLength(3);
    expect([now[0].color, now[1].color, now[2].color]).toEqual([before[0].color, before[1].color, before[3].color]);
    expect(timelineOf(M).tracks[0].clips).toHaveLength(3);
    expect(names()[1]).toContain("第 3–6 句");
    expect(names()[1]).toContain("「寵物」");
    useEdits.getState().undo();
    expect(useEdits.getState().sections[M]).toHaveLength(4);
  });

  it("只改名字：不動時間軸，一筆復原", () => {
    chapters([0, 3, 7]);
    const tl = timelineOf(M);
    const past = useEdits.getState().past.length;
    const out = run("set_chapters", { chapters: [{ from: 0, title: "第1段" }, { from: 3, title: "貓狗大戰" }, { from: 7, title: "第3段" }] });
    expect(out.text).toContain("改了 1 段的名字");
    expect(timelineOf(M)).toBe(tl);
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(names()[1]).toContain("「貓狗大戰」");
    useEdits.getState().undo();
    expect(names()[1]).toContain("「第2段」");
    fails("set_chapters", { chapters: [{ from: 0, title: "第1段" }, { from: 3, title: "第2段" }, { from: 7, title: "第3段" }] }, /沒有變化/);
  });

  it("章節給錯：講原因", () => {
    fails("set_chapters", { chapters: [] }, /至少一段/);
    fails("set_chapters", { chapters: [{ from: 0, title: "" }] }, /title/);
    fails("set_chapters", { chapters: [{ from: 2, title: "a" }, { from: 2, title: "b" }] }, /from 一樣/);
  });

  it("下標記帶著備註，一筆復原", () => {
    const past = useEdits.getState().past.length;
    run("add_marker", { sentence: 7, title: "可以當預告" });
    expect(useEdits.getState().markers[M]).toMatchObject([{ ms: 7000, title: "可以當預告" }]);
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(run("get_state").text).toContain("第 7 句（0:07）「可以當預告」");
  });

  it("只復原自己做的；最上面是使用者做的就不動", () => {
    run("cut_sentences", { ranges: [{ from: 1, to: 2 }] });
    expect(run("undo_last").text).toContain("復原了「剪掉」");
    expect(derivedOf(M).outMs).toBe(10_000);
    run("cut_sentences", { ranges: [{ from: 1, to: 2 }] });
    useEdits.getState().addMarker(M, 5000);
    fails("undo_last", {}, /不是你在這段對話裡做的/);
  });

  it("換到別的錄音、沒有逐字稿：不動手", () => {
    useProject.setState({ activeMediaId: "other" } as never);
    fails("cut_sentences", { ranges: [{ from: 1, to: 2 }] }, /換到別的錄音/);
    useProject.setState({ activeMediaId: M } as never);
    useTranscript.setState({ byMedia: {} });
    fails("get_state", {}, /還沒有逐字稿/);
  });

  it("時間落在第幾句", () => {
    const t = tr();
    expect([0, 799, 850, 1000, 9999, 99999].map((ms) => sentenceAt(t, ms))).toEqual([0, 0, 1, 1, 9, 9]);
  });
});
