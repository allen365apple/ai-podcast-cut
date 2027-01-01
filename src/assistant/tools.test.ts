// 最後更新：2026-12-31 08:29（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：AI 搬章節跟拖章節結果一樣；分界塗在句子中間，句子不會被切開
import { beforeEach, describe, expect, it } from "vitest";
import { normalizeOutline } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { chapterize } from "../pipeline/chapterize";
import { enrichAnalysis } from "../pipeline/persist";
import { useEdits } from "../store/edits";
import { freeOutlineOf, outlineOf, useOutline } from "../store/outline";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { derivedOf, timelineOf } from "../tracks/current";
import { sectionRuns } from "../tracks/sections";
import { dropChapter } from "../timeline/chapterDrop";
import { rowsNow } from "./chapterList";
import { outAfter, pickRows } from "./pick";
import { nowLine, runTool, sentenceAt, ToolError, TOOLS } from "./tools";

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

  it("放在某一章後面：落在整章的尾巴；編號照成品的先後，搬完再講第幾章也對", () => {
    chapters([0, 3, 6, 8]);
    const out = run("copy_part", { chapter: 4, after_chapter: 1, move: true });
    expect(out.text).not.toContain("被隔成");
    expect(names().map((x) => x.replace(/^.*：/, ""))).toEqual(["「第1段」", "「第4段」", "「第2段」", "「第3段」"]);
    // 現在的第 2 章是搬過來的那一章
    expect(run("edit_chapter", { chapter: 2, title: "收尾" }).edit).toBe(true);
    expect(useEdits.getState().sections[M].map((s) => s.title)).toEqual(["", "", "", "收尾"]);
    fails("copy_part", { chapter: 9, after_chapter: 1, move: true }, /1 到 4/);
  });

  it("分界塗在句子中間：AI 搬、拖、放到某一章某一句旁邊，結果都一樣，句子不會被切開", () => {
    chapters([0, 3, 6, 8]);
    // 第 4 句（3000–3800）、第 7 句（6000–6800）各塗在講到一半的地方
    const off = useEdits.getState().sections[M].map((s) => ({ ...s }));
    off[0].endMs = off[1].startMs = 3300;
    off[1].endMs = off[2].startMs = 6300;
    useEdits.setState({ sections: { [M]: off }, timelines: {} });
    const snap = () => ({ clips: timelineOf(M).tracks[0].clips.map((c) => [c.startMs, c.inMs, c.outMs]), sections: useEdits.getState().sections[M] });
    const halved = () => snap().clips.flatMap(([, a, b]) => [a, b]).filter((ms) => tr().words.some((w) => ms > w.startMs && ms < w.endMs));
    const back = () => {
      useEdits.getState().undo();
      expect(useEdits.getState().sections[M]).toEqual(off);
      expect(timelineOf(M).tracks[0].clips).toHaveLength(1);
    };
    // [AI 給的, 拖第幾列, 放到第幾格]
    for (const [args, who, g] of [[{ chapter: 2, at: "start" }, 1, 0], [{ chapter: 2, at: "end" }, 1, 4], [{ chapter: 4, after_chapter: 1 }, 3, 1], [{ chapter: 1, before_chapter: 3 }, 0, 2], [{ chapter: 4, before_sentence: 7 }, 3, 2], [{ from: 9, to: 10, before_chapter: 2 }, 3, 1]] as const) {
      const past = useEdits.getState().past.length;
      run("copy_part", { ...args, move: true });
      expect(useEdits.getState().past.length).toBe(past + 1);
      expect(halved()).toEqual([]);
      expect(derivedOf(M).outMs).toBe(10_000);
      const ai = snap();
      back();
      expect(dropChapter(M, rowsNow(M, derivedOf(M)), who, g)).toBe(true);
      expect(snap()).toEqual(ai);
      back();
    }
    // 複製也不切開句子，名條不多一小截
    run("copy_part", { chapter: 2, before_chapter: 4 });
    expect(halved()).toEqual([]);
    expect(sectionRuns(derivedOf(M), useEdits.getState().sections[M]).map((r) => r.id)).toEqual([off[0], off[1], off[2], off[1], off[3]].map((s) => s.id));
    back();
    fails("copy_part", { chapter: 2, after_chapter: 1, move: true }, /本來就在那裡/);
    // 被隔成兩處的一章，放在自己另一段旁邊：接成一整章，跟拖的一樣
    run("copy_part", { from: 10, to: 10, before_sentence: 5, move: true });
    const apart = useEdits.getState().past.length;
    run("copy_part", { chapter: 2, before_chapter: 3, move: true });
    expect(names().find((x) => x.includes("第2段"))).not.toContain("隔成");
    expect(halved()).toEqual([]);
    const joined = snap();
    useEdits.getState().undo();
    expect(useEdits.getState().past.length).toBe(apart);
    const rows = rowsNow(M, derivedOf(M));
    expect(rows.map((r) => `${r.part!.title}${r.nth}/${r.of}`)).toEqual(["第1段1/1", "第2段1/2", "第4段1/2", "第2段2/2", "第3段1/1", "第4段2/2"]);
    expect(dropChapter(M, rows, 1, 2)).toBe(true);
    expect(snap()).toEqual(joined);
  });

  it("插進一章的中間：照做，但講清楚哪一章被切開、各在哪裡", () => {
    chapters([0, 3, 6, 8]);
    const out = run("copy_part", { from: 9, to: 10, before_sentence: 2, move: true });
    expect(out.text).toMatch(/「第1段」現在被隔成 2 處/);
    expect(out.text).toContain("after_chapter");
    expect(names().find((x) => x.includes("第1段"))).toContain("隔成 2 處");
    // 散在兩處的那一章：整章一起搬，搬完又是一段
    const was = derivedOf(M).outMs;
    const again = run("copy_part", { chapter: 1, at: "end", move: true });
    expect(again.text).toContain("原本散在 2 處，現在接在一起");
    expect(names().map((x) => x.replace(/^.*：/, ""))).toEqual(["「第4段」", "「第2段」", "「第3段」", "「第1段」"]);
    expect(derivedOf(M).outMs).toBe(was);
  });

  it("每個工具的名字、說明、參數格式都有", () => {
    const names = TOOLS.map((x) => x.name);
    expect(new Set(names).size).toBe(names.length);
    for (const x of ["get_state", "cut_sentences", "copy_part", "copy_to_front", "suggest_highlights", "set_volume", "set_sound", "listen", "undo_last"]) expect(names).toContain(x);
    for (const x of TOOLS) expect(x.description.length > 10 && (x.inputSchema as { type: string }).type === "object").toBe(true);
  });

  it("精華：列清單不動剪輯；複製到最前面，正片一句都沒少，後面往後推，一筆復原", () => {
    const { pick, text } = run("suggest_highlights", { items: [{ from: 6, to: 7, title: "講狗", why: "有笑點" }, { from: 3, to: 4, title: "講貓" }] });
    expect(pick).toMatchObject({ use: "front", picked: [], items: [{ from: 2, to: 3 }, { from: 5, to: 6 }] });
    expect(text).toContain("複製到最前面");
    expect(useEdits.getState().past).toHaveLength(0);

    const before = timelineOf(M).tracks[0].clips;
    const out = run("copy_to_front", { ranges: [{ from: 3, to: 4 }] });
    expect(out.edit).toBe(true);
    expect(useEdits.getState().past).toHaveLength(1);
    // 2.0–3.8 秒，頭尾各留 0.12
    const clips = () => timelineOf(M).tracks[0].clips;
    expect(clips()[0]).toMatchObject({ startMs: 0, inMs: 1880, outMs: 3920 });
    expect(clips().slice(1).map((c) => [c.inMs, c.outMs, c.startMs - 2040])).toEqual(before.map((c) => [c.inMs, c.outMs, c.startMs]));
    expect(pickRows(pick!.items, tr(), derivedOf(M), "front").map((r) => r.state)).toEqual(["front", "open"]);
    // 再放一段：接在前一段精華後面
    run("copy_to_front", { ranges: [{ from: 6, to: 7 }] });
    expect(clips().slice(0, 3).map((c) => [c.inMs, c.startMs])).toEqual([[1880, 0], [4880, 2040], [0, 4080]]);
    fails("suggest_highlights", { items: [{ from: 6, to: 7, title: "講狗" }] }, /已經放在最前面/);
    useEdits.getState().undo();
    useEdits.getState().undo();
    expect(clips()).toEqual(before);
    expect(pickRows(pick!.items, tr(), derivedOf(M), "front").every((r) => r.state === "open")).toBe(true);
  });

  it.each([true, false])("精華：片頭音樂、中場音效跟著正片一起往後推（自動接合 %s）", (autoJoin) => {
    const sfx = (id: string, startMs: number, ms: number) => ({ id, mediaId: "sfx", inMs: 0, outMs: ms, startMs });
    const main = (id: string, inMs: number, outMs: number, startMs: number) => ({ id, mediaId: M, inMs, outMs, startMs });
    // 開著自動接合的主軌一定從 0 開始
    for (const lead of autoJoin ? [0] : [0, 3000]) {
      // lead：正片開始之前，先單獨放三秒片頭
      const tl = { ...timelineOf(M), autoJoin };
      useEdits.getState().commit(M, "x", { timeline: { ...tl, tracks: [{ ...tl.tracks[0], clips: [main("a", 0, 4000, lead), main("b", 4000, 10_000, lead + 4000)] }, { id: "t1", kind: "audio" as const, clips: [sfx("片頭", 0, 3500), sfx("中場", lead + 5000, 800)] }] } });
      const start = () => Object.fromEntries(timelineOf(M).tracks.flatMap((t) => t.clips.map((c) => [c.id, c.startMs])));
      const was = start();
      run("copy_to_front", { ranges: [{ from: 6, to: 7 }] });
      const now = start();
      const len = 2040;
      expect([lead, now["a"] - was["a"], now["b"] - was["b"], now["片頭"] - was["片頭"], now["中場"] - was["中場"]]).toEqual([lead, len, len, len, len]);
      useEdits.getState().undo();
    }
  });

  it("精華：剪掉過的地方不帶過去；整段都剪掉的不能放；沒開自動接合也是插進去", () => {
    run("cut_sentences", { ranges: [{ from: 4, to: 4 }, { from: 9, to: 9 }] });
    fails("copy_to_front", { ranges: [{ from: 9, to: 9 }] }, /不在成品裡/);
    useEdits.getState().commit(M, "x", { timeline: { ...timelineOf(M), autoJoin: false } });
    const was = derivedOf(M);
    const { pick } = run("suggest_highlights", { items: [{ from: 3, to: 5, title: "講貓" }] });
    const [row] = pickRows(pick!.items, tr(), was, "front");
    run("copy_to_front", { ranges: [{ from: 3, to: 5 }] });
    const now = derivedOf(M);
    expect(timelineOf(M).autoJoin).toBe(false);
    expect(now.outMs - was.outMs).toBeCloseTo(row.leftMs, -1);
    expect(now.keptMs - was.keptMs).toBe(now.outMs - was.outMs);
    expect(now.cuts.length).toBe(was.cuts.length);
  });

  it("讀逐字稿：一行一句帶編號，剪掉的有記號", () => {
    run("cut_sentences", { ranges: [{ from: 4, to: 5 }] });
    const text = run("read_transcript", { from: 3, to: 6 }).text;
    expect(text.split("\n")).toEqual(["[0:02]", "3 來聊", "4 ✂ 貓", "5 ✂ 還有", "6 狗"]);
  });

  it("逐字稿太長會分段，告訴它從哪裡接", () => {
    const r = run("read_transcript");
    expect(r.text).toContain("10 再見");
    expect(r.text).toContain("1 大家好");
    expect(r.label).toBe("讀逐字稿 0:00–0:09");
  });

  it("列清單給人勾：不動時間軸，照順序排，剪掉的不列", () => {
    run("cut_sentences", { ranges: [{ from: 9, to: 9 }] });
    const past = useEdits.getState().past.length;
    const r = run("suggest_cuts", { items: [{ from: 6, to: 7, title: "講狗", why: "離題" }, { from: 2, to: 3, title: "開場" }, { from: 9, to: 9, title: "結尾" }], target_minutes: 0.05 });
    expect(useEdits.getState().past.length).toBe(past);
    expect(r.edit).toBeUndefined();
    expect(r.pick).toEqual({ kind: "pick", picked: [], targetMs: 3000, items: [{ from: 1, to: 2, title: "開場", at: 1000 }, { from: 5, to: 6, title: "講狗", why: "離題", at: 5000 }] });
    expect(r.text).toMatch(/本來就剪掉了/);
    expect(r.text).toMatch(/離目標 0:03 還多/);
    fails("suggest_cuts", { items: [] }, /items/);
    fails("suggest_cuts", { items: [{ from: 2, to: 4, title: "a" }, { from: 4, to: 5, title: "b" }] }, /重疊/);
    fails("suggest_cuts", { items: [{ from: 2, to: 4 }] }, /title/);
    fails("suggest_cuts", { items: [{ from: 2, to: 100, title: "a" }] }, /句子編號/);
    fails("suggest_cuts", { items: [{ from: 9, to: 9, title: "a" }] }, /都剪掉了/);
  });

  it.each([true, false])("清單上寫的「剪完多長」跟真的剪下去一樣（自動接合 %s）", (autoJoin) => {
    const tl = timelineOf(M);
    useEdits.getState().commit(M, "x", { timeline: { ...tl, autoJoin } });
    run("cut_sentences", { ranges: [{ from: 3, to: 3 }] });
    const { items } = run("suggest_cuts", { items: [{ from: 2, to: 4, title: "a" }, { from: 5, to: 5, title: "b" }, { from: 10, to: 10, title: "c" }] }).pick!;
    const rows = pickRows(items, tr(), derivedOf(M));
    const guess = outAfter(M, rows, derivedOf(M));
    const each = rows.reduce((s, r) => s + r.leftMs, 0);
    const before = derivedOf(M).outMs;
    run("cut_sentences", { ranges: items.map((x) => ({ from: x.from + 1, to: x.to + 1 })) });
    expect(derivedOf(M).outMs).toBe(guess);
    expect(before - guess).toBeCloseTo(each, 0);
    expect(pickRows(items, tr(), derivedOf(M)).every((r) => r.state === "cut")).toBe(true);
    useEdits.getState().undo();
    expect(pickRows(items, tr(), derivedOf(M)).every((r) => r.state === "open")).toBe(true);
  });

  it("逐字稿重新辨識過：清單上的段落對不上就不能剪", () => {
    const { items } = run("suggest_cuts", { items: [{ from: 2, to: 4, title: "a" }] }).pick!;
    const other = tr();
    other.sentences[1] = { ...other.sentences[1], startMs: 1200 };
    expect(pickRows(items, other, derivedOf(M))[0].state).toBe("stale");
    expect(pickRows(items, undefined, derivedOf(M))[0].state).toBe("stale");
  });

  it("剪掉幾段是一筆復原，成品變短", () => {
    const past = useEdits.getState().past.length;
    const out = run("cut_sentences", { ranges: [{ from: 2, to: 3 }, { from: 8, to: 8 }] });
    expect(out.edit).toBe(true);
    expect(out.text).toContain("第 2–3、8 句");
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(derivedOf(M).outMs).toBeLessThan(7500);
    useEdits.getState().undo();
    expect(derivedOf(M).outMs).toBe(10_000);
  });

  it("已經剪掉的再剪、編號超出範圍、頭尾顛倒：講原因，不留下復原紀錄", () => {
    run("cut_sentences", { ranges: [{ from: 2, to: 3 }] });
    fails("cut_sentences", { ranges: [{ from: 2, to: 3 }] }, /本來就已經剪掉/);
    fails("cut_sentences", { ranges: [{ from: 4, to: 100 }] }, /1 到 10/);
    fails("cut_sentences", { ranges: [{ from: 6, to: 4 }] }, /to（4）不能比 from（6）/);
    fails("cut_sentences", { ranges: [{ from: 0, to: 1 }] }, /1 到 10/);
    fails("cut_sentences", {}, /ranges/);
    fails("沒有這個", {}, /能用的只有/);
  });

  it("主軌鎖住的時候講是鎖住了", () => {
    const tl = timelineOf(M);
    useEdits.getState().load(M, { timeline: { ...tl, tracks: [{ ...tl.tracks[0], locked: true }, ...tl.tracks.slice(1)] } });
    fails("cut_sentences", { ranges: [{ from: 2, to: 3 }] }, /鎖住/);
  });

  it("放回好幾段也是一筆復原", () => {
    run("cut_sentences", { ranges: [{ from: 2, to: 3 }, { from: 8, to: 8 }] });
    const past = useEdits.getState().past.length;
    const out = run("restore_sentences", { ranges: [{ from: 2, to: 3 }, { from: 8, to: 8 }] });
    expect(out.text).toContain("放回了第 2–3、8 句");
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(derivedOf(M).outMs).toBe(10_000);
    useEdits.getState().undo();
    expect(derivedOf(M).outMs).toBeLessThan(7500);
    fails("restore_sentences", { ranges: [{ from: 6, to: 6 }] }, /沒有被剪掉/);
  });

  it("只剪一句裡的幾個字；找不到就把那一句唸給它", () => {
    fails("cut_text", { sentence: 4, text: "狗" }, /這一句是：「貓」/);
    const out = run("cut_text", { sentence: 4, text: "貓" });
    expect(out.edit).toBe(true);
    expect(derivedOf(M).cuts).toHaveLength(1);
  });

  it("找字：回第幾句", () => {
    expect(run("find_text", { query: "報稅" }).text).toContain("8 [0:07] 報稅");
    expect(run("find_text", { query: "不存在的" }).text).toContain("找不到");
  });

  it("沒有章節時從頭設定：時間軸切開上色，一筆復原", () => {
    const past = useEdits.getState().past.length;
    const out = run("set_chapters", { chapters: [{ from: 1, title: "開場" }, { from: 4, title: "寵物" }, { from: 8, title: "報稅" }] });
    expect(out.edit).toBe(true);
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(useEdits.getState().sections[M]).toHaveLength(3);
    expect(timelineOf(M).tracks[0].clips).toHaveLength(3);
    expect(names().map((l) => l.replace(/，.*：/, " "))).toEqual(["1. 第 1–3 句 「開場」", "2. 第 4–7 句 「寵物」", "3. 第 8–10 句 「報稅」"]);
  });

  it("從沒有章節開始分、再復原：章節清單也回到空的；重做連名字一起回來", () => {
    const three = { chapters: [{ from: 1, title: "開場" }, { from: 4, title: "寵物" }, { from: 8, title: "報稅" }] };
    run("set_chapters", three);
    expect(names()).toHaveLength(3);
    useEdits.getState().undo();
    expect(useEdits.getState().sections[M] ?? []).toHaveLength(0);
    expect(run("get_state").text).toContain("章節：還沒分。");
    expect(outlineOf(M)).toBeNull();
    expect(freeOutlineOf(M)).toBeNull();
    // 這時候存檔，檔案裡也不會留著那份章節（不然重新整理又冒出來）
    const saved = enrichAnalysis({})[M] as Record<string, unknown>;
    expect(saved.outline).toBeUndefined();
    expect(saved.outlineFree).toBeUndefined();
    useEdits.getState().redo();
    expect((enrichAnalysis({})[M] as Record<string, unknown>).outline).toBeTruthy();
    expect(names().map((l) => l.replace(/，.*：/, " "))).toEqual(["1. 第 1–3 句 「開場」", "2. 第 4–7 句 「寵物」", "3. 第 8–10 句 「報稅」"]);
    expect(freeOutlineOf(M)?.parts).toHaveLength(3);
    // 再來一次也一樣：復原、重新分、再復原，最後還是空的
    useEdits.getState().undo();
    run("set_chapters", { chapters: [{ from: 1, title: "前半" }, { from: 6, title: "後半" }] });
    expect(names()).toHaveLength(2);
    run("undo_last");
    expect(run("get_state").text).toContain("章節：還沒分。");
    expect(outlineOf(M)).toBeNull();
    expect(freeOutlineOf(M)).toBeNull();
  });

  it("復原 AI 分的章節之後自己塗顏色：AI 那份的名字不會冒回來", () => {
    run("set_chapters", { chapters: [{ from: 1, title: "開場" }, { from: 4, title: "寵物" }] });
    useEdits.getState().undo();
    useEdits.getState().commit(M, "塗章節", { sections: [{ id: "s1", startMs: 0, endMs: 4000, color: 1, title: "" }] });
    expect(outlineOf(M)).toBeNull();
    expect(run("get_state").text).not.toContain("開場");
  });

  it("已經有分析好的章節時請 AI 重分、再復原：回到原本那一份", () => {
    useOutline.getState().set(M, normalizeOutline({ parts: [0, 5].map((from, i) => ({ title: `原本${i + 1}`, summary: "", from, points: [] })) }, tr())!);
    run("set_chapters", { chapters: [{ from: 1, title: "開場" }, { from: 4, title: "寵物" }, { from: 8, title: "報稅" }] });
    useEdits.getState().undo();
    expect(names().map((l) => l.replace(/^.*「(.*)」$/, "$1"))).toEqual(["原本1", "原本2"]);
    expect(useOutline.getState().free[M]).toBeUndefined();
  });

  it("復原之後又另外重新分析過：重做不會把新分析的那份蓋掉", () => {
    run("set_chapters", { chapters: [{ from: 1, title: "開場" }, { from: 4, title: "寵物" }] });
    useEdits.getState().undo();
    const fresh = normalizeOutline({ parts: [0, 6].map((from, i) => ({ title: `新的${i + 1}`, summary: "", from, points: [] })) }, tr())!;
    useOutline.getState().set(M, fresh);
    useEdits.getState().redo();
    expect(useOutline.getState().byMedia[M]).toBe(fresh);
  });

  it("名字和小重點一起改：復原那一筆，小重點也回去", () => {
    chapters([0, 3, 7]);
    const was = outlineOf(M)?.parts[1].points.map((x) => x.title);
    run("set_chapters", { chapters: [{ from: 1, title: "第1段" }, { from: 4, title: "貓狗", points: [{ from: 5, title: "還有" }] }, { from: 8, title: "第3段" }] });
    const points = () => outlineOf(M)?.parts[1].points.map((x) => x.title);
    expect(points()).toContain("還有");
    useEdits.getState().undo();
    expect(points()).toEqual(was);
    expect(points()).not.toContain("還有");
    useEdits.getState().redo();
    expect(points()).toContain("還有");
  });

  it("合併：拿掉中間的 from，沒改到的段落顏色不變，合起來是一個片段", () => {
    chapters([0, 3, 5, 7]);
    const before = useEdits.getState().sections[M];
    run("set_chapters", { chapters: [{ from: 1, title: "第1段" }, { from: 4, title: "寵物" }, { from: 8, title: "第4段" }] });
    const now = useEdits.getState().sections[M];
    expect(now).toHaveLength(3);
    expect([now[0].color, now[1].color, now[2].color]).toEqual([before[0].color, before[1].color, before[3].color]);
    expect(timelineOf(M).tracks[0].clips).toHaveLength(3);
    expect(names()[1]).toContain("第 4–7 句");
    expect(names()[1]).toContain("「寵物」");
    useEdits.getState().undo();
    expect(useEdits.getState().sections[M]).toHaveLength(4);
  });

  it("只改名字：不動時間軸，一筆復原", () => {
    chapters([0, 3, 7]);
    const tl = timelineOf(M);
    const past = useEdits.getState().past.length;
    const out = run("set_chapters", { chapters: [{ from: 1, title: "第1段" }, { from: 4, title: "貓狗大戰" }, { from: 8, title: "第3段" }] });
    expect(out.text).toContain("改了 1 段的名字");
    expect(timelineOf(M)).toBe(tl);
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(names()[1]).toContain("「貓狗大戰」");
    useEdits.getState().undo();
    expect(names()[1]).toContain("「第2段」");
    fails("set_chapters", { chapters: [{ from: 1, title: "第1段" }, { from: 4, title: "第2段" }, { from: 8, title: "第3段" }] }, /沒有變化/);
  });

  it("章節給錯：講原因", () => {
    fails("set_chapters", { chapters: [] }, /至少一段/);
    fails("set_chapters", { chapters: [{ from: 1, title: "" }] }, /title/);
    fails("set_chapters", { chapters: [{ from: 3, title: "a" }, { from: 3, title: "b" }] }, /from 一樣/);
  });

  it("下標記帶著備註，一筆復原", () => {
    const past = useEdits.getState().past.length;
    run("add_marker", { sentence: 8, title: "可以當預告" });
    expect(useEdits.getState().markers[M]).toMatchObject([{ ms: 7000, title: "可以當預告" }]);
    expect(useEdits.getState().past.length).toBe(past + 1);
    expect(run("get_state").text).toContain("第 8 句（0:07）「可以當預告」");
  });

  it("復原：最近一步不管誰做的都退，講清楚是誰的；自己反悔只退自己的", () => {
    run("cut_sentences", { ranges: [{ from: 2, to: 3 }] });
    expect(run("undo_last").text).toContain("復原了你做的「剪掉「今天」到「來聊」」");
    expect(derivedOf(M).outMs).toBe(10_000);
    run("cut_sentences", { ranges: [{ from: 2, to: 3 }] });
    useEdits.getState().addMarker(M, 5000);
    fails("undo_last", { scope: "own" }, /不是你做的/);
    const out = run("undo_last");
    expect(out.text).toContain("復原了使用者自己做的");
    // 只退一步就只退一步，不順便遞一顆「全部復原」
    expect(out.more).toBeUndefined();
    expect(run("undo_last").more).toBeUndefined();
    expect(derivedOf(M).outMs).toBe(10_000);
  });

  it("這段對話全部復原：中間夾著使用者改的就不動，讓他自己決定", () => {
    const past = () => useEdits.getState().past.length;
    run("cut_sentences", { ranges: [{ from: 2, to: 3 }] });
    run("cut_sentences", { ranges: [{ from: 7, to: 7 }] });
    expect(run("undo_last", { scope: "conversation" }).text).toContain("2 步都復原了");
    expect(past()).toBe(0);
    run("cut_sentences", { ranges: [{ from: 2, to: 3 }] });
    useEdits.getState().addMarker(M, 5000);
    const out = run("undo_last", { scope: "conversation" });
    expect(out.edit).toBeUndefined();
    expect(out.text).toContain("使用者自己改的 1 步");
    expect([past(), !!out.more]).toEqual([2, true]);
    useEdits.setState({ past: [] });
    fails("undo_last", { scope: "conversation" }, /不在復原紀錄裡/);
    fails("undo_last", {}, /沒有可以復原的/);
  });

  it("每一句附的現況：成品長度、剪掉哪些、切點、最近誰改了什麼", () => {
    expect(nowLine(M)).toContain("還沒剪掉任何東西");
    run("cut_sentences", { ranges: [{ from: 2, to: 3 }] });
    useEdits.getState().addMarker(M, 5000);
    const line = nowLine(M);
    expect(line).toContain("成品長 0:08（錄音原本 0:10）");
    expect(line).toContain("剪掉的：第 2–3 句");
    expect(line).toContain("主軌切點：0:0");
    expect(line).toMatch(/最近的修改（新的在前）：使用者自己「.*」、你「剪掉「.+」」/);
  });

  it("換到別的錄音、沒有逐字稿：不動手", () => {
    useProject.setState({ activeMediaId: "other" } as never);
    fails("cut_sentences", { ranges: [{ from: 2, to: 3 }] }, /換到別的錄音/);
    useProject.setState({ activeMediaId: M } as never);
    useTranscript.setState({ byMedia: {} });
    fails("get_state", {}, /還沒有逐字稿/);
  });

  it("時間落在第幾句", () => {
    const t = tr();
    expect([0, 799, 850, 1000, 9999, 99999].map((ms) => sentenceAt(t, ms))).toEqual([0, 0, 1, 1, 9, 9]);
  });
});
