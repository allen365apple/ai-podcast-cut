// 最後更新：2026-12-29 20:13（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：遮蔽與組內容的測試
import { describe, expect, it } from "vitest";
import { bodyOf, extras, machine } from "./compose";
import { scrub } from "./scrub";

describe("公開之前先遮", () => {
  it("路徑連檔名一起遮，後面的錯誤原因留著", () => {
    expect(scrub("打不開 /Users/ming/Desktop/EP1 來賓 小華.wav: No such file")).toBe("打不開 〈檔案.wav〉: No such file");
    expect(scrub('open "C:\\Users\\ming\\Music\\第一集.mp3" failed')).toBe('open "〈檔案.mp3〉" failed');
    expect(scrub("寫入專案失敗：/Volumes/外接 硬碟/節目/a.aicut.json：權限不足")).toBe("寫入專案失敗：〈檔案.json〉：權限不足");
    expect(scrub("在 \\\\nas\\show\\x 找不到")).not.toContain("nas");
    expect(scrub("open /Users/ming/EP1 來賓 小華.wav failed (os error 2)")).toBe("open 〈檔案.wav〉 failed (os error 2)");
    expect(scrub("讀 /Users/ming/a.wav 備份/小華/b.wav 失敗")).toBe("讀 〈檔案.wav〉 失敗");
    expect(scrub("讀 /Users/ming/a.wav.peaks/小華/b")).toBe("讀 〈檔案〉");
    expect(scrub("file:///Users/ming/a")).toBe("〈檔案〉");
  });
  it("只有檔名、信箱、金鑰、這一集的名字", () => {
    expect(scrub("「第一集.wav」讀不到")).toBe("「〈檔案.wav〉」讀不到");
    expect(scrub("ming@example.com 登入失敗")).toBe("〈信箱〉 登入失敗");
    expect(scrub(`token ${"ghp_"}${"a1B2".repeat(6)} bad`)).toBe("token 〈金鑰〉 bad");
    expect(scrub("EP1 特別集 輸出失敗", ["EP1", "EP1 特別集", ""])).toBe("〈名稱〉 輸出失敗");
  });
  it("不是路徑的不動", () => {
    for (const s of ["x is undefined @http://localhost:5480/assets/index-abc.js:12", "比例 3/4，1:30 到 2:00", "按 ⌘S 沒反應", "and/or"]) expect(scrub(s)).toBe(s);
  });
});

describe("回報的內容", () => {
  const base = { version: "1.0（abc1234）", machine: "macOS・Edge 143", name: "", troubles: [], now: 10 * 60_000, names: [] };
  it("沒填稱呼、沒有錯誤就不寫", () => {
    expect(bodyOf(" 按了沒反應 \n", extras(base))).toBe("按了沒反應\n\n---\n\n- 版本：1.0（abc1234）\n- 電腦：macOS・Edge 143");
  });
  it("錯誤新的在前，遮過，不會跳出程式碼框", () => {
    const s = extras({ ...base, name: " 小明 ", names: ["秘密集"], troubles: [{ at: 0, text: "舊的" }, { at: 9.5 * 60_000, text: "秘密集 ```\n壞了" }] });
    expect(s).toContain("- 回報的人：小明");
    expect(s).toContain("```\n不到一分鐘前　〈名稱〉 ''' 壞了\n10 分鐘前　舊的\n```");
  });
  it("認得瀏覽器", () => {
    expect(machine("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0")).toBe("macOS・Edge 143");
    expect(machine("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36")).toBe("Windows・Chrome 142");
    expect(machine("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15")).toBe("macOS・Safari 18");
    expect(machine("?")).toBe("");
  });
});
