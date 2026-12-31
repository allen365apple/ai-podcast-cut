// 最後更新：2026-12-30 16:55（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6；T3 Code）
// 修改摘要：新建。按「上架」帶過去的內容，以及連不上時退回剪輯台自己的上架台
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  hand: { outMs: 61_000.4, hints: [{ id: "a", ms: 0, title: "開場" }, { id: "b", ms: 30_000.6, title: "第二段" }, { id: "c", ms: 40_000, title: " " }] } as unknown,
  srt: "1\n00:00:00,000 --> 00:00:01,000\n測試\n" as string | null,
  send: vi.fn(),
  error: vi.fn(),
  range: vi.fn(),
}));
vi.mock("../pipeline/shownotes", () => ({ handoffOf: () => h.hand }));
vi.mock("../pipeline/subtitles", () => ({ srtOf: (_: string, r: unknown) => (h.range(r), h.srt) }));
vi.mock("../store/project", () => ({ useProject: { getState: () => ({ media: [{ id: "m", name: "EP12 夜班.wav" }] }) } }));
vi.mock("../store/shownotes", () => ({
  publishOf: () => ({ meta: { episodeNo: "", guests: "某來賓", sponsor: "", links: "", notes: "" }, output: { range: { from: 1, to: 2 } }, chapterTitles: { b: "改過的名字" } }),
}));
vi.mock("../ui", () => ({ toast: { error: h.error } }));
vi.mock("./env", () => ({ isWeb: () => true }));
vi.mock("../api", () => ({ api: { studioLinkHandoff: h.send, studioLinkStatus: vi.fn() }, errMessage: (e: Error) => e.message }));

import { sendToStudio, studioEpisode } from "./studioHandoff";
import { noteLink } from "./studioLink";

const tab = { opener: {} as unknown, location: { href: "about:blank" }, focus: vi.fn() };
const open = vi.fn((): unknown => tab);

beforeEach(() => {
  vi.clearAllMocks();
  tab.opener = {};
  tab.location.href = "about:blank";
  h.srt = "1\n00:00:00,000 --> 00:00:01,000\n測試\n";
  vi.stubGlobal("window", { open });
  noteLink({ host: "studio.example.com", phase: "online", problem: null, working: [] });
});

describe("按「上架」", () => {
  it("帶過去的是剪好、輸出的那一段；改過的章節名稱和檔名裡的集數都在", () => {
    expect(studioEpisode("m")).toEqual({
      name: "EP12 夜班",
      srt: h.srt,
      duration_ms: 61_000,
      meta: { episode_no: "12", guests: "某來賓", sponsor: "", links: "", notes: "" },
      chapters: [{ ms: 0, title: "開場" }, { ms: 30_001, title: "改過的名字" }],
    });
    expect(h.range).toHaveBeenCalledWith({ from: 1, to: 2 });
  });

  it("連接了就在工作台打開，那一頁碰不到剪輯台", async () => {
    h.send.mockResolvedValue("https://studio.example.com/?from=abc");
    expect(await sendToStudio("m")).toEqual({ done: true });
    expect(tab.location.href).toBe("https://studio.example.com/?from=abc");
    expect(tab.opener).toBeNull();
  });

  it("沒連接、被解除：不送也不開分頁", async () => {
    noteLink({ host: null, phase: "off", problem: null, working: [] });
    expect(await sendToStudio("m")).toEqual({ done: false });
    noteLink({ host: "studio.example.com", phase: "revoked", problem: null, working: [] });
    expect(await sendToStudio("m")).toEqual({ done: false });
    expect(open).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it("連不上：說一聲，把開好的分頁交給剪輯台自己的上架台", async () => {
    h.send.mockRejectedValue(new Error("連不上"));
    expect(await sendToStudio("m")).toEqual({ done: false, tab });
    expect(h.error).toHaveBeenCalledOnce();
    expect(tab.location.href).toBe("about:blank");
  });

  it("沒有字幕可以帶：照舊", async () => {
    h.srt = null;
    expect(await sendToStudio("m")).toEqual({ done: false, tab });
    expect(h.send).not.toHaveBeenCalled();
  });
});
