// 最後更新：2026-12-28 15:03（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：磁吸、自動接合的圖示
// lucide 沒有、或不夠好認的圖示，用同一個 24 格畫法自己補。
import { createLucideIcon } from "lucide-react";

/** 磁吸：開口朝上的 U 形磁鐵，兩端是磁極。 */
export const SnapIcon = createLucideIcon("Snap", [
  ["path", { d: "M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0Z", key: "u" }],
  ["path", { d: "M5 8.5h4", key: "l" }],
  ["path", { d: "M15 8.5h4", key: "r" }],
]);

/** 自動接合：後面那塊往前面那塊靠過去。 */
export const JoinIcon = createLucideIcon("Join", [
  ["rect", { x: "2", y: "7", width: "5", height: "10", rx: "1", fill: "currentColor", key: "a" }],
  ["path", { d: "M14 12H9.5", key: "s" }],
  ["path", { d: "m11.5 9.5-2.5 2.5 2.5 2.5", key: "h" }],
  ["rect", { x: "15.5", y: "7", width: "6.5", height: "10", rx: "1", key: "b" }],
]);
