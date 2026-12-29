// 最後更新：2026-12-28 18:40（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：測試跟著改：右鍵沒有效果與修復
import { beforeEach, describe, expect, it } from "vitest";
import { collapseSeparators, commandsToMenu, selectionMenuItems } from "./menuModel";
import { OK, commandsIn, registerCommands, resetCommands } from "./registry";
import type { Command } from "./types";
import type { MenuItem } from "../ui/MenuPanel";

function cmd(p: Partial<Command> & { id: string }): Command {
  return { title: p.id, group: "effect", enabled: () => OK, run: () => {}, ...p };
}

function kids(it: MenuItem): MenuItem[] {
  return typeof it.children === "function" ? it.children() : (it.children ?? []);
}

beforeEach(() => resetCommands());

describe("collapseSeparators", () => {
  it("頭尾與連續的分隔線收掉", () => {
    const sep = { separator: true };
    const a = { label: "a" };
    const b = { label: "b" };
    expect(collapseSeparators([sep, a, sep, sep, b, sep])).toEqual([a, sep, b]);
  });
});

describe("commandsToMenu", () => {
  it("section 變了才畫線；停用的變 muted + title；quick 先於 dialog", () => {
    registerCommands([
      cmd({ id: "x.dialog", section: "噪音", pairId: "x", variant: "dialog" }),
      cmd({ id: "x.quick", section: "噪音", pairId: "x", variant: "quick" }),
      cmd({ id: "y", section: "音量", enabled: () => ({ ok: false, why: "先開啟一個音檔" }) }),
    ]);
    const items = commandsToMenu(commandsIn("effect"));
    expect(items.map((i) => (i.separator ? "---" : i.dataId))).toEqual(["x.quick", "x.dialog", "---", "y"]);
    const y = items[3];
    expect(y.muted).toBe(true);
    expect(y.title).toBe("先開啟一個音檔");
    expect(items[0].muted).toBe(false);
  });
  it("hideWhy：那個原因的項目直接不畫", () => {
    registerCommands([cmd({ id: "a", enabled: () => ({ ok: false, why: "先在波形上拖一段" }) }), cmd({ id: "b" })]);
    expect(commandsToMenu(commandsIn("effect"), { hideWhy: ["先在波形上拖一段"] }).map((i) => i.dataId)).toEqual(["b"]);
  });
  it("動態子指令變成子選單", () => {
    registerCommands([cmd({ id: "p", children: () => [cmd({ id: "p.1", title: "one" }), cmd({ id: "p.2", title: "two" })] })]);
    const [it] = commandsToMenu(commandsIn("effect"));
    expect(kids(it).map((k) => k.label)).toEqual(["one", "two"]);
    expect(it.onClick).toBeUndefined();
  });
});

function seedSelectionCommands() {
  registerCommands([
    cmd({ id: "playback.playSelection", title: "播放選取", simpleLabel: "播放這段", group: "playback", surfaces: ["context"] }),
    cmd({ id: "playback.loop", group: "playback", surfaces: ["context"] }),
    cmd({ id: "edit.cut", title: "剪掉", simpleLabel: "剪掉選的這段", group: "edit", surfaces: ["context"], shortcuts: ["Delete"] }),
    cmd({ id: "edit.keepOnly", group: "edit", surfaces: ["context"] }),
    cmd({ id: "effect.mute", group: "effect", surfaces: ["context"] }),
    cmd({ id: "effect.hidden", group: "effect", surfaces: ["context"], enabled: () => ({ ok: false, why: "先選一段" }) }),
    cmd({ id: "effect.gain.preset.p6", group: "effect", surfaces: ["context"] }),
    cmd({ id: "repair.cleanup.quick", group: "repair", surfaces: ["context"], pairId: "c", variant: "quick", enabled: () => ({ ok: false, why: "還沒有波形分析，量不到底噪" }) }),
    cmd({ id: "repair.cleanup.dialog", group: "repair", surfaces: ["context"], pairId: "c", variant: "dialog" }),
    cmd({ id: "select.clear", group: "select", surfaces: ["context"] }),
  ]);
}

describe("selectionMenuItems", () => {
  it("只有剪接用的項目：效果與修復在右上角的面板，不在右鍵裡", () => {
    seedSelectionCommands();
    const items = selectionMenuItems();
    const labels = items.map((i) => (i.separator ? "---" : String(i.label)));
    expect(labels).not.toContain("效果");
    expect(labels).not.toContain("修復");
    expect(items.some((i) => String(i.dataId ?? "").startsWith("effect.") || String(i.dataId ?? "").startsWith("repair."))).toBe(false);
    expect(items.map((i) => i.dataId)).toContain("edit.cut");
    expect(labels.some((l, i) => l === "---" && labels[i + 1] === "---")).toBe(false);
    expect(labels[labels.length - 1]).not.toBe("---");
    // 沒登記的 id 不會留下空位：每個非分隔線項目都有標籤
    expect(items.every((i) => i.separator || (typeof i.label === "string" && i.label.length > 0))).toBe(true);
    expect(items.map((i) => i.dataId)).not.toContain("edit.copy");
  });
});

