// 最後更新：2026-12-29 07:47（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：頂列開面板那一組開關的樣子（Toolbar 和 ModelMenu 共用）
/** 開面板的那一組（聲音、效果、章節、AI 對話）：包在同一個凹槽裡，開著的那幾顆浮起來。可以同時開好幾塊，所以不是單選。 */
export const PANEL_SWITCH = "relative grid h-7 w-9 shrink-0 place-items-center rounded transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-accent/60";
export const PANEL_ON = "bg-elevated text-fg shadow-e1";
export const PANEL_OFF = "text-fg/60 hover:text-fg active:bg-fg/10";
