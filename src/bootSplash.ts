// 最後更新：2026-12-29 03:13（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：開場畫面的收尾從 App 搬出來，剪輯台和上架台那一頁共用

/** 開場畫面至少待這麼久（毫秒）：能開始用了就不要讓人等。 */
const SPLASH_MIN_MS = 0;
const SPLASH_FADE_MS = 300;

/**
 * React 已掛載 → 撤掉 index.html 的開場畫面。
 * 直接 remove() 的話，開場動畫在快的機器上只會閃一下就不見（等於白做），
 * 所以從網頁開始算至少讓它待滿 SPLASH_MIN_MS 再淡出；減少動態偏好時不等。
 */
export function hideBootSplash(): void {
  const el = document.getElementById("boot-splash");
  if (!el || el.classList.contains("done")) return; // StrictMode 會跑兩次
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const wait = reduced ? 0 : Math.max(0, SPLASH_MIN_MS - performance.now());
  window.setTimeout(() => {
    el.classList.add("done");
    window.setTimeout(() => el.remove(), SPLASH_FADE_MS);
  }, wait);
}
