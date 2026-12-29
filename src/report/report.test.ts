// 最後更新：2026-12-29 20:52（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：加測寫到最長也過得了主程式和收件口的上限
import { describe, expect, it } from "vitest";
import { bodyOf, extras, machine, plain, TEXT_MAX, TITLE_MAX } from "./compose";
import { scrub } from "./scrub";

describe("公開之前先遮", () => {
  it("資料夾路徑遮掉，留下檔名和後面的錯誤原因", () => {
    for (const [from, to] of [
      ["打不開 /Users/ming/Desktop/EP1 小華.wav: No such file", "打不開 〈路徑〉/EP1 小華.wav: No such file"],
      ['open "/Users/ming/EP13 (final).mp3" failed', 'open "〈路徑〉/EP13 (final).mp3" failed'],
      ["C:\\Users\\ming\\Bob's show, 二.wav 讀不到", "〈路徑〉/Bob's show, 二.wav 讀不到"],
      ["寫入專案失敗：/Volumes/外接 硬碟/EP1：上/a.aicut.json：權限不足", "寫入專案失敗：〈路徑〉/a.aicut.json：權限不足"],
      ["讀 ~/我的 資料夾（二）", "讀 〈路徑〉"],
      ["file:///Users/ming/a", "〈路徑〉"],
      ["從 /Users/ming/a.wav 複製到 D:\\ming\\b.wav 失敗", "從 〈路徑〉/b.wav 失敗"],
      ["在 \\\\nas\\show\\x 找不到", "在 〈路徑〉"],
    ])
      expect(scrub(from)).toBe(to);
    expect(scrub("讀 /Users/ming/a.wav.peaks/b")).not.toContain("ming");
  });
  it("信箱、金鑰", () => {
    expect(scrub("ming@example.com 登入失敗")).toBe("〈信箱〉 登入失敗");
    expect(scrub(`token ${"ghp_"}${"a1B2".repeat(6)} bad`)).toBe("token 〈金鑰〉 bad");
  });
  it("檔名、網址、比例不動", () => {
    for (const s of ["「EP1 小華.wav」讀不到", "x is undefined @http://localhost:5480/assets/index-abc.js:12", "比例 3/4，1:30 到 2:00", "按 ⌘S 沒反應", "and/or"]) expect(scrub(s)).toBe(s);
  });
});

describe("回報的內容", () => {
  const base = { version: "1.0（abc1234）", machine: "macOS・Edge 143", troubles: [], now: 10 * 60_000 };
  it("沒填稱呼、沒有錯誤就不寫", () => {
    expect(bodyOf(" 按了沒反應 \n", extras(base))).toBe("按了沒反應\n\n---\n\n- 版本：1.0（abc1234）\n- 電腦：macOS・Edge 143");
    expect(extras({ ...base, name: " 小明 " })).toContain("- 回報的人：小明");
  });
  it("寫到最長、錯誤附滿，還過得了收件口（12000 字）和主程式（48 KB）", () => {
    const troubles = Array.from({ length: 8 }, (_, i) => ({ at: i, text: `${i}${"錯".repeat(399)}` }));
    const body = bodyOf("字".repeat(TEXT_MAX), extras({ ...base, name: "名".repeat(40), troubles }));
    expect(body.length).toBeLessThanOrEqual(12_000);
    expect(new TextEncoder().encode("題".repeat(TITLE_MAX) + body).length).toBeLessThanOrEqual(48 * 1024);
  });
  it("錯誤新的在前，遮過，不會跳出程式碼框；畫面上不顯示那兩行記號", () => {
    const s = extras({ ...base, troubles: [{ at: 0, text: "舊的" }, { at: 9.5 * 60_000, text: "/Users/ming/a.wav: ```\n壞了" }] });
    expect(s).toContain("```\n不到一分鐘前　〈路徑〉/a.wav: ''' 壞了\n10 分鐘前　舊的\n```");
    expect(plain(s)).not.toContain("```");
  });
  it("認得瀏覽器", () => {
    expect(machine("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0")).toBe("macOS・Edge 143");
    expect(machine("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36")).toBe("Windows・Chrome 142");
    expect(machine("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15")).toBe("macOS・Safari 18");
    expect(machine("?")).toBe("");
  });
});
