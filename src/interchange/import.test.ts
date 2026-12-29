// 最後更新：2026-12-28 20:54（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：測試：來源檔去哪裡找、問使用者的那段話
import { describe, expect, it } from "vitest";
import { summary, whereToLook } from "./import";

describe("匯入別的軟體的剪接", () => {
  it("來源檔先看對方寫的位置，再看這份錄音和時間軸檔旁邊（含上一層）", () => {
    expect(whereToLook({ id: "a", name: "REC001.WAV", path: "/old/mac/REC001.WAV" }, ["/rec/第一集/REC001-REC003 分軌/混音.wav", "/Downloads/t.drt"])).toEqual([
      "/old/mac/REC001.WAV",
      "/rec/第一集/REC001-REC003 分軌/REC001.WAV",
      "/rec/第一集/REC001.WAV",
      "/Downloads/REC001.WAV",
      "/REC001.WAV",
    ]);
    // 沒寫位置；兩個檔在同一個資料夾不重複
    expect(whereToLook({ id: "a", name: "a.wav" }, ["/x/y/main.wav", "/x/y/t.xml"])).toEqual(["/x/y/a.wav", "/x/a.wav"]);
    expect(whereToLook({ id: "a", name: "a.wav" }, ["C:\\rec\\main.wav"])).toEqual(["C:\\rec\\a.wav", "C:\\a.wav"]);
  });

  it("問的那段話：幾段、剪完多長、剪掉多少；有沒帶過來的才列", () => {
    const base = { clips: [{ id: "c", mediaId: "m", inMs: 0, outMs: 60_000, startMs: 0 }], keptMs: 60_000, others: 0, skipped: 0, gaps: 0, fades: 0, lostFades: 0 };
    expect(summary("第一集", base, 90_000).split("\n")).toEqual(["「第一集」有 1 段，剪完 1:00（剪掉 0:30）。", "主軌現在的剪接會換成這一份，可以復原。", "・那邊的效果、EQ、壓縮器不會帶過來"]);
    const full = summary("第一集", { ...base, others: 2, skipped: 3, gaps: 1, fades: 4, lostFades: 5 }, 90_000);
    expect(full.split("\n")).toHaveLength(8);
    expect(full).toContain("另外 2 條軌");
    expect(full).toContain("4 個淡化照那邊的長度");
    expect(full).toContain("5 個淡化帶不過來");
  });
});
