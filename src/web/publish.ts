// 最後更新：2026-12-30 16:55（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6；T3 Code）
// 修改摘要：開上架台那一頁可以沿用已經開好的空白分頁
// 上架台是同一個網站的另一頁（網址多一個記號）。兩頁共用同一份專案檔，
// 所以交棒的規矩跟「獨立視窗」一樣：這一頁先存好，另一頁才從檔案接著做。
import { askResume } from "./tabs";
import { keepPlayhead, settled } from "./window";

const PUBLISH_QUERY = "?publish";
/** 固定的分頁名字：再按一次「上架台」會回到同一頁，不會越開越多。 */
export const PUBLISH_TAB = "aicut-publish";

export function isPublishPage(): boolean {
  return typeof location !== "undefined" && location.search === PUBLISH_QUERY;
}

/**
 * 開上架台那一頁。瀏覽器只准在按下去的當下開新分頁，所以先開一張空白的，
 * 等這一頁存好了才讓它進上架台。已經開好的可以直接給（`tab`）。blocked = 被瀏覽器擋下；unsaved = 沒存好，不交棒。
 */
export async function openPublishPage(flush: () => Promise<void>, tab?: Window): Promise<"ok" | "blocked" | "unsaved"> {
  const w = tab ?? window.open("", PUBLISH_TAB);
  if (!w) return "blocked";
  if (!(await settled(flush))) {
    w.close();
    return "unsaved";
  }
  keepPlayhead();
  w.location.href = `${location.origin}/${PUBLISH_QUERY}`;
  w.focus();
  return "ok";
}

/** 上架台 → 剪輯台。剪輯台那一頁還開著就請它接回去（這一頁之後自己關），不然這一頁直接變成剪輯台。沒存好回 false。 */
export async function backToEditor(flush: () => Promise<void>): Promise<boolean> {
  if (!(await settled(flush))) return false;
  if (await askResume()) return true;
  window.name = ""; // 這一頁要變成剪輯台了：之後再開上架台，要開在新的分頁
  location.href = `${location.origin}/`;
  return true;
}
