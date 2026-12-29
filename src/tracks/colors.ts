// 最後更新：2026-12-28 21:11（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：章節顏色從八個加到十六個，自動選色十六段以內都不重複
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
  // 後面八個是章節多的時候用的。只能往後加：存檔記的是編號，前面的順序和顏色不能動
  { name: "棕", rgb: "150 104 70" },
  { name: "翠綠", rgb: "46 158 116" },
  { name: "深藍", rgb: "58 84 168" },
  { name: "洋紅", rgb: "178 72 196" },
  { name: "酒紅", rgb: "148 54 88" },
  { name: "橄欖", rgb: "122 126 58" },
  { name: "天藍", rgb: "100 178 224" },
  { name: "灰", rgb: "128 134 146" },
] as const;

export const colorOf = (i = 0, alpha = 1): string => `rgb(${COLORS[((i % COLORS.length) + COLORS.length) % COLORS.length].rgb} / ${alpha})`;
