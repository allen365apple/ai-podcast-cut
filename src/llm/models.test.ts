// 最後更新：2026-12-26 01:52（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：選模型與推理強度的測試
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../store/settings";
import type { AiModels } from "../api";
import { choiceOf, pickModel } from "./models";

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
