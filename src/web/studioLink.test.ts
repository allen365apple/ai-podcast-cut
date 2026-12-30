// 最後更新：2026-12-30 17:27（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6；T3 Code）
// 修改摘要：新的說明也要有翻譯
import { describe, expect, it } from "vitest";
import type { StudioLink } from "../api";
import en from "../locales/en";
import ja from "../locales/ja";
import zhHans from "../locales/zh-Hans";
import { linkHost, linkNote } from "./studioLink";

const on: StudioLink = { host: "studio.example.com", phase: "online", problem: null, working: [] };

describe("連接碼", () => {
  it("講得出會連到哪裡", () => {
    expect(linkHost(" https://studio.example.com/connect#abc_DEF-123 ")).toBe("studio.example.com");
  });
  it("不是 https、沒有代碼、夾帶帳號的都不收", () => {
    for (const bad of ["", "abc", "http://studio.example.com/#abcdefgh1", "https://studio.example.com/", "https://a:b@studio.example.com/#abcdefgh1", "javascript:alert(1)#abcdefgh1"]) {
      expect(linkHost(bad), bad).toBeNull();
    }
  });
});

describe("狀態說明", () => {
  it("正在做的事優先，沒事就不說", () => {
    expect(linkNote(on)).toBeNull();
    expect(linkNote({ ...on, problem: "busy" })).toContain("忙");
    expect(linkNote({ ...on, problem: "busy", working: ["generate"] })).toBe("正在寫文案");
    expect(linkNote({ ...on, phase: "revoked", problem: "login" })).toBeNull();
  });
  it("每一句都有翻譯", () => {
    const problems = (["login", "engine", "busy", "cap", "old"] as const).map((problem) => linkNote({ ...on, problem }));
    const works = ["generate", "regenerate", "cover_plan", "cover_check", "mention_links", "split_title", "keywords"].map((w) => linkNote({ ...on, working: [w] }));
    for (const s of [...problems, ...works, "連線中", "已連接", "連不上", "要重新連接", "你的 Codex 個人規則會一起送給 ChatGPT"]) {
      expect(s).toBeTruthy();
      for (const c of [en, ja, zhHans]) expect(c[s!], s!).toBeTruthy();
    }
  });
});
