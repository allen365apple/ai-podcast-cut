// 最後更新：2026-12-26 02:31（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增照剪完的長度移動播放線
// 跳播的純函式：剪除區間（已合併、排序）上的查詢。
export interface Range {
  startMs: number;
  endMs: number;
}

/** ms 落在哪個剪除區（索引）；沒有回 -1。 */
export function cutIndexAt(cuts: Range[], ms: number): number {
  let lo = 0;
  let hi = cuts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cuts[mid];
    if (ms < c.startMs) hi = mid - 1;
    else if (ms >= c.endMs) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** 若 ms 在剪除區內 → 回該區結束點（可播放的下一點）；否則回 ms。 */
export function nextPlayable(cuts: Range[], ms: number): number {
  const i = cutIndexAt(cuts, ms);
  return i < 0 ? ms : cuts[i].endMs;
}

/** 下一個剪除區的起點（ms 之後）；沒有回 Infinity。 */
export function nextCutStart(cuts: Range[], ms: number): number {
  let lo = 0;
  let hi = cuts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cuts[mid].startMs <= ms) lo = mid + 1;
    else hi = mid;
  }
  return lo < cuts.length ? cuts[lo].startMs : Number.POSITIVE_INFINITY;
}

/**
 * 從 ms 往前 / 往後走 deltaMs，只算**留下來**的長度；剪掉的地方當作不存在。
 *
 * 用來源時間直接加減會卡在接點：往左一格就掉進剪掉的那一段，又被跳播推回右邊，永遠過不去。
 */
export function moveEdited(cuts: Range[], ms: number, deltaMs: number): number {
  let pos = ms;
  let left = Math.abs(deltaMs);
  if (deltaMs >= 0) {
    pos = nextPlayable(cuts, pos);
    for (;;) {
      const s = nextCutStart(cuts, pos);
      if (left < s - pos) return pos + left;
      left -= s - pos;
      pos = cuts[cutIndexAt(cuts, s)].endMs;
    }
  }
  const inside = cutIndexAt(cuts, pos);
  if (inside >= 0) pos = cuts[inside].startMs;
  for (;;) {
    // 左邊最近一個剪除區（結尾在 pos 或更左）
    let i = cuts.length - 1;
    while (i >= 0 && cuts[i].endMs > pos) i -= 1;
    const e = i >= 0 ? cuts[i].endMs : 0;
    if (i < 0 || left <= pos - e) return Math.max(0, pos - left);
    left -= pos - e;
    pos = cuts[i].startMs;
  }
}

/** 來源時間 → 剪後時鐘（剪除區內視為該區起點的剪後時間）。 */
export function editedTimeAt(cuts: Range[], ms: number): number {
  let removed = 0;
  for (const c of cuts) {
    if (c.endMs <= ms) removed += c.endMs - c.startMs;
    else if (c.startMs < ms) {
      removed += ms - c.startMs;
      break;
    } else break;
  }
  return Math.max(0, ms - removed);
}
