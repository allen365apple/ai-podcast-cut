// 最後更新：2026-12-31 06:35（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：不到 1 秒的長度不能寫成 0:00；句子開頭的字怎麼取
import { expect, it } from "vitest";
import { headOf } from "./analysis/outline";
import { formatLen } from "./time";

it("長度：不到 1 秒的寫到小數，1 秒以上照舊", () => {
  expect([600, 999, 30, 1000, 65_000, 0].map(formatLen)).toEqual(["0.6 秒", "0.9 秒", "0.1 秒", "0:01", "1:05", "0:00"]);
});

it("句子開頭的字：太長才截，尾巴的標點不要", () => {
  expect(headOf("大家好，")).toBe("大家好");
  expect(headOf("今天來聊聊露營這件事")).toBe("今天來聊聊露營這…");
  expect(headOf("  ，")).toBe("");
});
