// 最後更新：2027-01-02 04:15（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：這台電腦自己的工作台認得出來；其他 http 網址不收
import { describe, expect, it } from "vitest";
import type { StudioLink } from "../api";
import en from "../locales/en";
import ja from "../locales/ja";
import zhHans from "../locales/zh-Hans";
import { linkHost, linkNote, onThisMac } from "./studioLink";

const on: StudioLink = { host: "studio.example.com", phase: "online", problem: null, working: [] };

describe("連接碼", () => {
  it("講得出會連到哪裡", () => {
    expect(linkHost(" https://studio.example.com/connect#abc_DEF-123 ")).toBe("studio.example.com");
  });
  it("這台電腦自己的工作台不用 https，長得像的不算", () => {
    expect(linkHost("http://127.0.0.1:8800/connect#abc_DEF-123")).toBe("127.0.0.1:8800");
    expect(linkHost("http://localhost:8800/#abc_DEF-123")).toBe("localhost:8800");
    expect(["127.0.0.1:5580", "localhost", "127.0.0.1.evil.example", null].map(onThisMac)).toEqual([true, true, false, false]);
    for (const bad of ["http://127.0.0.1.evil.example/#abcdefgh1", "http://192.168.1.5:8800/#abcdefgh1", "http://127.0.0.1@evil.example/#abcdefgh1", "http://a:b@127.0.0.1/#abcdefgh1"]) {
      expect(linkHost(bad), bad).toBeNull();
    }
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
    for (const s of [...problems, ...works, "連線中", "已連接", "連不上", "要重新連接", "連接這台電腦的工作台", "這台電腦", "你的 Codex 個人規則會一起送給 ChatGPT"]) {
      expect(s).toBeTruthy();
      for (const c of [en, ja, zhHans]) expect(c[s!], s!).toBeTruthy();
    }
  });
});
