// 最後更新：2026-12-28 22:58（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增 aiLabel 的測試
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../store/settings";
import type { AiModels } from "../api";
import { aiLabel, choiceOf, pickModel } from "./models";

const live: AiModels = {
  models: [
    { id: "a", name: "A", efforts: ["low", "medium", "high"], default_effort: "low" },
    { id: "b", name: "B", efforts: ["low", "medium"], default_effort: "medium" },
  ],
  model: "b",
  effort: "low",
};

describe("選模型", () => {
  it("以前存的簡稱對得到現在的模型", () => {
    expect(choiceOf("claude", { ...DEFAULT_SETTINGS, claude_model: "opus" }, undefined).model?.name).toBe("Claude Opus 5.6");
  });
  it("ChatGPT 沒選過就是 codex 自己的設定", () => {
    const c = choiceOf("codex", DEFAULT_SETTINGS, live);
    expect([c.model?.id, c.effort]).toEqual(["b", "low"]);
  });
  it("選過之後不再看 codex 的設定", () => {
    const c = choiceOf("codex", { ...DEFAULT_SETTINGS, codex_model: "a" }, live);
    expect([c.model?.id, c.effort]).toEqual(["a", "low"]);
  });
  it("換到沒有那一級的模型，改用它的預設", () => {
    expect(pickModel("codex", live.models[1], "high")).toEqual({ codex_model: "b", codex_effort: "medium" });
    expect(pickModel("codex", live.models[0], "high")).toEqual({ codex_model: "a", codex_effort: "high" });
  });
  it("Gemini 的強度接在名稱後面，來回一致", () => {
    const { models } = choiceOf("antigravity", DEFAULT_SETTINGS, undefined);
    const saved = pickModel("antigravity", models[1], "high");
    expect(saved).toEqual({ gemini_model: "gemini-4-neon-high" });
    const c = choiceOf("antigravity", { ...DEFAULT_SETTINGS, ...saved }, undefined);
    expect([c.model?.id, c.effort]).toEqual(["gemini-4-neon", "high"]);
  });
});

describe("現在是哪個 AI 的那一行", () => {
  it("模型名字已經帶著那一家就不重複", () => {
    expect(aiLabel("Claude", "Claude Haiku 5.5", "中")).toBe("Claude Haiku 5.5・中");
    expect(aiLabel("ChatGPT", "GPT-6.1", "高")).toBe("ChatGPT・GPT-6.1・高");
  });
  it("沒有模型就只有那一家，也不寫推理強度", () => {
    expect(aiLabel("Gemini", null, "高")).toBe("Gemini");
  });
});
