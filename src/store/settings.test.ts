// 最後更新：2026-12-26 01:21（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：AI 狀態判斷的測試
import { describe, expect, it } from "vitest";
import { aiName, aiState } from "./settings";

const cli = (installed: boolean, logged_in: boolean) => ({ installed, logged_in, version: null, path: null });
const none = { claude: null, codex: null, agy: null, llm: {} };

describe("aiState", () => {
  it("裝了、登入了才算可以用", () => {
    expect(aiState("antigravity", { ...none, agy: cli(true, true) })).toBe("ready");
    expect(aiState("antigravity", { ...none, agy: cli(true, false) })).toBe("login");
    expect(aiState("codex", { ...none, codex: cli(false, false) })).toBe("missing");
    expect(aiState("claude", { ...none, claude: cli(true, false) })).toBe("login");
  });

  it("還沒查到不能說沒安裝", () => {
    expect(aiState("antigravity", { ...none, claude: cli(true, true) })).toBe("checking");
  });

  it("API 看的是設定齊不齊", () => {
    expect(aiState("openai-api", none)).toBe("unset");
    expect(aiState("openai-api", { ...none, llm: { "openai-api": { ready: true } as never } })).toBe("ready");
  });

  it("名稱用大家認得的", () => {
    expect(["claude", "codex", "antigravity", "openai-api"].map(aiName)).toEqual(["Claude", "ChatGPT", "Gemini", "API 金鑰"]);
  });
});
