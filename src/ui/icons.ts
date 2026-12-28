// 最後更新：2026-12-28 17:54（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：效果面板補上噪音樣本、換一段時量測值跟著更新、效果的圖示改成 fx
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

/** 效果：剪輯軟體慣用的「fx」兩個字。 */
export const FxIcon = createLucideIcon("Fx", [
  ["path", { d: "M10.5 5H9a2.5 2.5 0 0 0-2.5 2.5V19", key: "f" }],
  ["path", { d: "M3.5 11h6", key: "bar" }],
  ["path", { d: "m13.5 11 7 8", key: "x1" }],
  ["path", { d: "m20.5 11-7 8", key: "x2" }],
]);
