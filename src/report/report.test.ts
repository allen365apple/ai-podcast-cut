// 最後更新：2026-12-29 20:31（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：遮蔽、欄位、附對話的測試
import { describe, expect, it } from "vitest";
import type { Msg } from "../assistant/record";
import { bodyOf, draftText, extras, machine, talkOf, TALK_MAX, titleOf, type Draft } from "./compose";
import { scrub } from "./scrub";

describe("公開之前先遮", () => {
  it("路徑連檔名一起遮，認得副檔名的話留下後面的錯誤原因", () => {
    for (const [from, to] of [
      ["打不開 /Users/ming/Desktop/EP1 來賓 小華.wav: No such file", "打不開 〈檔案.wav〉: No such file"],
      ["打不開 /Users/ming/EP13（來賓 小華）.wav: No such file", "打不開 〈檔案.wav〉: No such file"],
      ['open "/Users/ming/EP13 (final 小華).mp3" failed', 'open "〈檔案.mp3〉" failed'],
      ["C:\\Users\\ming\\Bob's show, 小華.wav 讀不到", "〈檔案.wav〉 讀不到"],
      ["寫入專案失敗：/Volumes/外接 硬碟/EP1：小華/a.aicut.json：權限不足", "寫入專案失敗：〈檔案.json〉：權限不足"],
      ["讀 /Users/ming/a.wav.peaks/小華/b", "讀 〈檔案〉"],
      ["讀 ~/EP13：小華（二）", "讀 〈檔案〉"],
      ["file:///Users/ming/a", "〈檔案〉"],
      ["在 \\\\nas\\show\\x 找不到", "在 〈檔案〉"],
    ]) for (const said of [false, true]) expect(scrub(from, [], said)).toBe(to);
  });
  it("只有檔名：錯誤訊息裡整個檔名都遮；人講的話只遮那一串", () => {
    expect(scrub("「EP1 來賓 小華.wav」讀不到")).toBe("「〈檔案.wav〉」讀不到");
    expect(scrub("讀不到：EP13（來賓 小華）.wav")).toBe("讀不到：〈檔案.wav〉");
    expect(scrub("我把 EP13（來賓 小華）.wav 拖進來，沒反應", [], true)).toBe("我把 〈檔案.wav〉 拖進來，沒反應");
  });
  it("信箱、金鑰、這一集的名字", () => {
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
  const draft: Draft = { kind: "bug", about: "分割", expected: "切成兩段", actual: "沒反應\n一直", workaround: "", turns: 1 };
  it("AI 寫的欄位；空的不列", () => {
    expect(titleOf(draft)).toBe("分割：沒反應");
    expect(draftText(draft)).toBe("**種類**：壞了\n\n**關於**：分割\n\n**本來應該**：切成兩段\n\n**實際上**：沒反應\n一直");
    expect(draftText({ ...draft, workaround: "用快捷鍵" })).toContain("**後來怎麼做**：用快捷鍵");
  });
  it("附對話：只有那幾輪兩邊講的話，遮過，太長從前面省略", () => {
    const say = (id: string, role: Msg["role"], text: string): Msg => ({ id, role, ts: 0, parts: [{ kind: "step", label: "查了逐字稿", ok: true }, { kind: "text", text }] });
    const list = [say("u1", "user", "前一輪"), say("a1", "assistant", "好"), say("u2", "user", "秘密集 按分割沒反應"), say("a2", "assistant", "放了卡片"), say("u3", "user", "後來的")];
    expect(talkOf(list, "a2", 1, ["秘密集"])).toBe("使用者：〈名稱〉 按分割沒反應\n\nAI：放了卡片");
    expect(talkOf([say("u1", "user", "> 〔1:00–1:10，第 3–4 句〕\n> 節目裡的話\n\n這段剪不掉"), say("a1", "assistant", "他說：\n> 節目裡的話\n收到")], "a1", 1, [])).toBe("使用者：〈引用的逐字稿〉\n\n這段剪不掉\n\nAI：他說：\n〈引用的逐字稿〉\n收到");
    expect(talkOf(list, "a2", 9, [])).toContain("前一輪");
    expect(talkOf(list, "沒有這則", 1, [])).toBe("");
    const long = talkOf([say("u1", "user", "字".repeat(TALK_MAX)), say("a1", "assistant", "好")], "a1", 1, []);
    expect(long).toBe("（前面太長，省略）\n\nAI：好");
    expect(bodyOf("x", "- 版本：1", "使用者：一\n\nAI：二")).toBe("x\n\n---\n\n- 版本：1\n\n最近的對話：\n\n> 使用者：一\n>\n> AI：二");
  });
});
