// 最後更新：2026-12-26 06:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：綠與青調開，跟還沒上色的片段分得出來
// 標記與章節的顏色。存檔裡只記編號，換色票不用改存檔。
export const COLORS = [
  { name: "紅", rgb: "207 84 78" },
  { name: "橘", rgb: "211 128 56" },
  { name: "黃", rgb: "196 166 48" },
  { name: "綠", rgb: "126 164 54" },
  { name: "青", rgb: "40 146 176" },
  { name: "藍", rgb: "76 124 205" },
  { name: "紫", rgb: "137 106 205" },
  { name: "粉紅", rgb: "203 92 152" },
] as const;

export const colorOf = (i = 0, alpha = 1): string => `rgb(${COLORS[((i % COLORS.length) + COLORS.length) % COLORS.length].rgb} / ${alpha})`;
