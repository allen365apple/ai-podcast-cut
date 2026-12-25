// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：片段與標記的八種顏色
// 標記與章節的顏色。存檔裡只記編號，換色票不用改存檔。
export const COLORS = [
  { name: "紅", rgb: "207 84 78" },
  { name: "橘", rgb: "211 128 56" },
  { name: "黃", rgb: "191 158 44" },
  { name: "綠", rgb: "72 150 96" },
  { name: "青", rgb: "44 148 152" },
  { name: "藍", rgb: "76 124 205" },
  { name: "紫", rgb: "137 106 205" },
  { name: "粉紅", rgb: "203 92 152" },
] as const;

export const colorOf = (i = 0, alpha = 1): string => `rgb(${COLORS[((i % COLORS.length) + COLORS.length) % COLORS.length].rgb} / ${alpha})`;
