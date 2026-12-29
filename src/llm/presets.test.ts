// 最後更新：2026-12-26 04:42（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：拿掉已經停用的功能
import { describe, it, expect } from "vitest";
import { endpointOf, isApiBackendId, LLM_PRESETS, normalizeBase, presetsFor } from "./presets";

// normalize_base 的案例與 Rust 端（src-tauri/src/llm/mod.rs 的 normalize_base_cases）刻意寫成同一組：
// 兩邊算出來的網址不一樣的話，設定畫面顯示的「實際會打」就是騙人的。
describe("Base URL 正規化", () => {
  it("沒有 path 才補 /v1，自帶 path 原樣不動", () => {
    expect(normalizeBase("https://api.openai.com")).toBe("https://api.openai.com/v1");
    expect(normalizeBase("https://api.openai.com/")).toBe("https://api.openai.com/v1");
    expect(normalizeBase("https://api.openai.com/v1")).toBe("https://api.openai.com/v1");
    expect(normalizeBase("https://api.openai.com/v1/")).toBe("https://api.openai.com/v1");
    expect(normalizeBase("http://localhost:11434/v1")).toBe("http://localhost:11434/v1");
    expect(normalizeBase("http://localhost:11434")).toBe("http://localhost:11434/v1");
    expect(normalizeBase("https://open.bigmodel.cn/api/paas/v4")).toBe("https://open.bigmodel.cn/api/paas/v4");
    expect(normalizeBase("https://api.moonshot.cn/anthropic")).toBe("https://api.moonshot.cn/anthropic");
    expect(normalizeBase("  https://api.anthropic.com  ")).toBe("https://api.anthropic.com/v1");
    expect(normalizeBase("")).toBe("");
  });

  it("端點路徑依協定家族而不同", () => {
    expect(endpointOf("anthropic-api", "https://api.anthropic.com")).toBe("https://api.anthropic.com/v1/messages");
    expect(endpointOf("openai-api", "http://127.0.0.1:1234/v1")).toBe("http://127.0.0.1:1234/v1/chat/completions");
    expect(endpointOf("openai-api", "")).toBe("");
  });
});

describe("預設服務清單", () => {
  it("只列出屬於該後端的項目，http 的一律標成地端", () => {
    expect(presetsFor("anthropic-api").every((p) => p.backend === "anthropic-api")).toBe(true);
    expect(presetsFor("openai-api").some((p) => p.id === "ollama")).toBe(true);
    for (const p of LLM_PRESETS) {
      expect(p.baseUrl).toMatch(/^https?:\/\//);
      if (p.baseUrl.startsWith("http://")) expect(p.local).toBe(true);
    }
  });

  it("後端 id 判定", () => {
    expect(isApiBackendId("openai-api")).toBe(true);
    expect(isApiBackendId("anthropic-api")).toBe(true);
    expect(isApiBackendId("claude")).toBe(false);
    expect(isApiBackendId("codex")).toBe(false);
  });
});
