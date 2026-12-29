/// <reference types="vite/client" />
// 最後更新：2026-12-29 20:19（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：多一個建置時寫入的提交編號

// 由 vite.config.ts 的 define 於建置期注入（值來自 package.json 的 version）。
declare const __APP_VERSION__: string;
/** 這一版的提交編號（短的）。 */
declare const __APP_COMMIT__: string;
