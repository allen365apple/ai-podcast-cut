// 最後更新：2026-12-31 03:42（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：「大一點」只動一小格
import { beforeEach, describe, expect, it, vi } from "vitest";

const rates = vi.fn();
vi.mock("../engine/player", () => ({ heardMs: () => 0, seek: vi.fn(), seekSrc: vi.fn(), pause: vi.fn(), playRange: vi.fn(), setRate: (r: number) => rates(r) }));

import type { Transcript } from "../analysis/types";
import type { ExportDraft } from "../analysis/exportPresets";
import { api } from "../api";
import { installCommands } from "../commands";
import { useDialogs } from "../store/dialogs";
import { useDock } from "../store/dock";
import { useEdits } from "../store/edits";
import { useJobs } from "../store/jobs";
import { useOutline } from "../store/outline";
import { useProject } from "../store/project";
import { useSettings } from "../store/settings";
import { usePublish } from "../store/shownotes";
import { useSound } from "../store/sound";
import { useSoundPanel } from "../store/soundPanel";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { useUi } from "../store/ui";
import { runTool, ToolError } from "./tools";

const M = "m1";
const tr = (): Transcript => {
  const words = Array.from({ length: 10 }, (_, i) => ({ id: i, segId: 0, startMs: i * 1000, endMs: i * 1000 + 800, text: `第${i}句`, norm: `第${i}句`, prob: 1 }));
  return { words, segments: [], vad: [], language: "zh", model: "", sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs, endsWithQuestion: false })), durationMs: 10_000 };
};
const run = (name: string, args: unknown = {}) => runTool(M, name, args);
const past = () => useEdits.getState().past.length;
const undo = () => useEdits.getState().undo();
const redo = () => useEdits.getState().redo();
const fails = (name: string, args: unknown, why: RegExp) => {
  const n = past();
  expect(() => run(name, args)).toThrowError(why);
  expect(() => run(name, args)).toThrowError(ToolError);
  expect(past()).toBe(n);
};
const render = () => useDialogs.getState().stack.find((e) => e.id === "render")?.props as { range: unknown; draft: ExportDraft } | undefined;

describe("AI 用剪輯以外的地方", () => {
  beforeEach(() => {
    installCommands();
    rates.mockClear();
    vi.spyOn(api, "settingsSet").mockImplementation(async (s) => s);
    useOutline.setState({ byMedia: {}, free: {}, view: {}, past: {} });
    useEdits.setState({ past: [], future: [] });
    useEdits.getState().load(M, {});
    useEdits.getState().clear(M);
    useTimeline.getState().clearSelection();
    useTimeline.getState().clearMarks();
    useDialogs.getState().closeAll();
    useJobs.setState({ jobs: [] });
    usePublish.setState({ byMedia: {} });
    useSettings.setState((s) => ({ s: { ...s.s, hotwords: "林小芳", corrections: "林小芳 = 林曉方", export_presets: [] } }));
    useTranscript.setState({ byMedia: { [M]: tr() }, local: {} });
    useProject.setState({ activeMediaId: M, name: null, targetLufs: -16, leveling: false, media: [{ id: M, path: "/x/EP7.wav", name: "EP7.wav", fingerprint: "", probe: { duration_ms: 10_000, channels: 2 }, analysis: "ready" }] } as never);
  });

  it("改專案名稱：一筆復原，跟檔名一樣就是沒取名；使用者後來改過的不蓋掉", () => {
    expect(run("rename_project", { name: "  露營 特輯 " }).edit).toBe(true);
    expect(useProject.getState().name).toBe("露營 特輯");
    expect(run("get_state").text).toContain("專案名稱：露營 特輯");
    expect(past()).toBe(1);
    undo();
    expect(useProject.getState().name).toBeNull();
    redo();
    expect(useProject.getState().name).toBe("露營 特輯");
    useProject.getState().setName("我自己取的");
    run("undo_last");
    expect(useProject.getState().name).toBe("我自己取的");
    run("rename_project", { clear: true });
    expect(useProject.getState().name).toBeNull();
    fails("rename_project", { name: "EP7" }, /沒有變化/);
    fails("rename_project", {}, /要給 name/);
  });

  it("輸出視窗：只設好、不輸出；再講一次只換那一樣", () => {
    const out = run("prepare_export", { preset: "youtube-talk", file_name: "露營/特輯.mp3", what: "audio" });
    expect(out.edit).toBeUndefined();
    expect(out.text).toContain("還沒有輸出");
    expect(render()?.draft).toMatchObject({ preset: "youtube-talk", format: "mp3", targetLufs: -14, leveling: true, name: "露營 特輯", what: "audio" });
    run("prepare_export", { format: "wav", bit_depth: 24 });
    expect(render()?.draft).toMatchObject({ format: "wav", bitDepth: 24, targetLufs: -14, name: "露營 特輯" });
    run("prepare_export", { start: "0:02", end: "0:05" });
    expect(render()).toMatchObject({ range: { startMs: 2000, endMs: 5000 }, draft: { span: true, whole: false } });
    run("prepare_export", { range: "all" });
    expect(render()?.draft.whole).toBe(true);
    expect(useJobs.getState().jobs).toHaveLength(0);
    expect(past()).toBe(0);
    expect(useProject.getState()).toMatchObject({ targetLufs: -16, leveling: false });
  });

  it("輸出視窗：做不到的講原因，不會打開一半", () => {
    fails("prepare_export", { preset: "沒有" }, /youtube-talk/);
    fails("prepare_export", { format: "exe" }, /format 只有/);
    fails("prepare_export", { target_lufs: -5 }, /target_lufs 只有/);
    fails("prepare_export", { stems: true }, /分軌/);
    fails("prepare_export", { range: "marks" }, /沒有標/);
    fails("prepare_export", { start: "0:06", end: "0:02" }, /end 要比 start 晚/);
    useTranscript.setState({ byMedia: {} });
    fails("prepare_export", { what: "srt" }, /逐字稿/);
    expect(render()).toBeUndefined();
    useJobs.setState({ jobs: [{ id: "j", kind: "render", mediaId: M, status: "running" }] } as never);
    fails("prepare_export", {}, /正在輸出/);
  });

  it("輸出視窗：總音量是手動的要講；標了入出點就先選那一段", () => {
    run("set_sound", { master_gain_db: 3 });
    expect(run("prepare_export", { target_lufs: -14 }).text).toContain("手動");
    useDialogs.getState().closeAll();
    useTimeline.setState({ markInMs: 1000, markOutMs: 3000 });
    expect(run("prepare_export", {}).text).toContain("0:01–0:03");
    expect(render()?.range).toEqual({ startMs: 1000, endMs: 3000 });
    useDialogs.getState().closeAll();
    run("open_window", { window: "export" });
    expect(render()?.range).toEqual({ startMs: 1000, endMs: 3000 });
  });

  it("畫面：速率、縮放、逐字稿排法、面板，都不算剪輯，回答講原本是什麼", () => {
    useUi.getState().setTextView("focus");
    const out = run("set_view", { speed: 1.5, transcript_view: "para", text_size: 99, panel: "effects", show: true, place: "left" });
    expect(rates).toHaveBeenCalledWith(1.5);
    expect(useUi.getState()).toMatchObject({ textView: "para", textSize: 44 });
    expect(useSoundPanel.getState().effect).toBe(true);
    expect(useDock.getState().layout.areas.left).toContain("effects");
    expect(out.text).toContain("原本只亮現在這句");
    expect(out.edit).toBeUndefined();
    expect(past()).toBe(0);
    useUi.getState().setTextSize(16);
    expect(run("set_view", { text_size: "bigger" }).text).toContain("19（原本 16）");
    run("set_view", { text_size: "smaller", line_gap: "bigger" });
    expect(useUi.getState()).toMatchObject({ textSize: 16, textGap: 115 });
    run("set_view", { line_gap: 100 });
    run("set_view", { panel: "effects", place: "float" });
    expect(useDock.getState().layout.floating).toContain("effects");
    run("set_view", { panel: "effects", place: "home" });
    expect(useDock.getState().layout.areas.left).toContain("effects");
    useDock.getState().reset();
  });

  it("畫面：有一樣給錯就整個不做", () => {
    useUi.getState().setTextView("focus");
    fails("set_view", { transcript_view: "line", speed: 3 }, /speed 只有/);
    fails("set_view", { transcript_view: "line", panel: "ai", show: false }, /使用者自己開關/);
    fails("set_view", { transcript_view: "line", panel: "timeline", show: false }, /不能關掉/);
    fails("set_view", { transcript_view: "line", panel: "timeline", place: "left" }, /只能放在/);
    fails("set_view", { transcript_view: "line", listen: "before" }, /沒有處理前後/);
    fails("set_view", { transcript_view: "line", fold_mics: true }, /沒有分軌/);
    fails("set_view", { transcript_view: "line", track: 9, track_height: 80 }, /track 要是/);
    fails("set_view", {}, /要給一樣/);
    expect(useUi.getState().textView).toBe("focus");
    expect(rates).not.toHaveBeenCalled();
    run("set_sound", { denoise: { db: 12 } });
    run("set_view", { listen: "before" });
    expect(useSound.getState().dry).toBe(true);
    run("set_view", { listen: "after" });
    expect(useSound.getState().dry).toBe(false);
  });

  it("詞表：看、加、拿掉，各是一筆復原", () => {
    const now = () => [useSettings.getState().s.hotwords, useSettings.getState().s.corrections];
    const was = now();
    expect(run("edit_glossary", {}).text).toContain("林小芳 = 林曉方");
    expect(run("edit_glossary", { query: "阿明" }).text).toContain("沒有「阿明」");
    run("edit_glossary", { action: "add", right: "阿明", wrongs: ["阿民", "阿鳴?"] });
    expect(now()).toEqual(["林小芳,阿明", "林小芳 = 林曉方\n阿明 = 阿民、阿鳴?"]);
    undo();
    expect(now()).toEqual(was);
    redo();
    run("edit_glossary", { action: "remove", right: "阿明", wrongs: ["阿鳴"] });
    expect(now()[1]).toContain("阿明 = 阿民");
    expect(now()[1]).not.toContain("阿鳴");
    run("edit_glossary", { action: "remove", right: "林小芳" });
    expect(now()[0]).toBe("阿明");
    run("undo_last");
    expect(now()[0]).toBe("林小芳,阿明");
    fails("edit_glossary", { action: "add", right: "林小芳" }, /沒有變化/);
    fails("edit_glossary", { action: "remove", right: "誰" }, /沒有「誰」/);
    fails("edit_glossary", { action: "add" }, /right/);
  });

  it("上架資料：看、填、改章節名字，一筆復原；不會送出去", () => {
    run("set_chapters", { chapters: [{ from: 1, title: "開場" }, { from: 6, title: "正題" }] });
    const n = past();
    expect(run("publish_info").text).toMatch(/集數（episode_no）：空的，會用檔名認出來的 7[^]*2\. .+ 正題/);
    expect(past()).toBe(n);
    run("publish_info", { guests: "阿明", episode_no: 8, chapter_titles: [{ chapter: 2, title: "搭帳篷" }] });
    expect(usePublish.getState().byMedia[M].meta).toMatchObject({ guests: "阿明", episodeNo: "8" });
    expect(run("publish_info").text).toContain("搭帳篷");
    expect(run("get_state").text).toContain("正題");
    expect(past()).toBe(n + 1);
    undo();
    expect(usePublish.getState().byMedia[M]).toBeUndefined();
    redo();
    run("publish_info", { guests: "" });
    expect(usePublish.getState().byMedia[M].meta).toMatchObject({ guests: "", episodeNo: "8" });
    fails("publish_info", { guests: "" }, /沒有變化/);
    fails("publish_info", { pick_title: 1 }, /還沒寫文案/);
    fails("publish_info", { chapter_titles: [{ chapter: 9, title: "a" }] }, /1 到 2/);
  });

  it("上架資料：文案寫好之後挑標題、改描述", () => {
    const result = { titles: [{ label: "", text: "甲" }, { label: "", text: "乙" }], description: "描述", post: "貼文", cover: { episode: "", main: "", sub: "" }, chapters: [], intro: "", postBody: "", confirmations: [], madeAt: "", by: "" };
    usePublish.getState().setResult(M, result);
    run("publish_info", { pick_title: 2, description: "新的描述" });
    expect(usePublish.getState().byMedia[M]).toMatchObject({ picked: 1, result: { description: "新的描述", post: "貼文" } });
    undo();
    expect(usePublish.getState().byMedia[M]).toMatchObject({ picked: 0, result: { description: "描述" } });
    fails("publish_info", { pick_title: 3 }, /1 到 2/);
  });
});
