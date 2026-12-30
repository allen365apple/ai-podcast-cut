// 最後更新：2026-12-31 05:50（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：從 deskTools 搬出來：每一塊面板叫什麼、開著沒、怎麼打開
import { useDock, type PanelId } from "../store/dock";
import { useProject } from "../store/project";
import { useSoundPanel } from "../store/soundPanel";
import { useUi } from "../store/ui";

/** AI 用的名字 → 哪一塊、畫面上叫什麼。 */
export const PANEL: Record<string, { id: PanelId; name: string }> = {
  media: { id: "media", name: "媒體" },
  transcript: { id: "transcript", name: "逐字稿" },
  chapters: { id: "chapters", name: "章節" },
  sound: { id: "tools", name: "聲音" },
  effects: { id: "effects", name: "效果" },
  timeline: { id: "timeline", name: "時間軸" },
  ai: { id: "ai", name: "AI 助手" },
};

/** 現在看得到哪幾塊（跟 ProShell 同一個算法）。 */
export function shown(): Set<PanelId> {
  const { railOpen, aiOpen } = useUi.getState();
  const { sound, effect } = useSoundPanel.getState();
  const has = !!useProject.getState().activeMediaId;
  return new Set<PanelId>(["media", "transcript", "timeline", ...(railOpen && has ? (["chapters"] as const) : []), ...(sound && has ? (["tools"] as const) : []), ...(effect && has ? (["effects"] as const) : []), ...(aiOpen ? (["ai"] as const) : [])]);
}

export function showPanel(id: PanelId, on: boolean): void {
  if (id === "chapters") useUi.getState().setRailOpen(on);
  else if (id === "tools" || id === "effects") useSoundPanel.getState()[on ? "show" : "hide"](id === "tools" ? "sound" : "effect");
  if (on) useDock.getState().raise(id);
}
