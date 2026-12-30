// 最後更新：2026-12-30 14:10（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：開始拖的時候通知時間軸：每一區空出一格
// 拖到一半時瀏覽器不讓網頁讀拖的是什麼（放開才給），所以清單開始拖的時候記在這裡，時間軸來問。

/** 從媒體清單拖過來的東西。 */
export const MEDIA_DRAG = "application/x-aicut-media";

let dragged: string | null = null;
const starters = new Set<() => void>();
const enders = new Set<() => void>();

export function startMediaDrag(id: string): void {
  dragged = id;
  // 等這一次事件過去再動畫面：拖曳剛開始就改版面，瀏覽器會把拖曳取消掉
  setTimeout(() => dragged && starters.forEach((f) => f()));
}

/** 正在拖的是哪一個；沒有在拖就是 null。 */
export const draggedMedia = (): string | null => dragged;

/** 放開、按 Esc、拖到別的地方放掉，都會走到這裡。 */
export function endMediaDrag(): void {
  dragged = null;
  enders.forEach((f) => f());
}

/** 開始拖了；回傳取消登記。 */
export function onMediaDragStart(fn: () => void): () => void {
  starters.add(fn);
  return () => void starters.delete(fn);
}

/** 拖完要收拾的事；回傳取消登記。 */
export function onMediaDragEnd(fn: () => void): () => void {
  enders.add(fn);
  return () => void enders.delete(fn);
}
