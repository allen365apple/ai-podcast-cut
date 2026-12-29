// 最後更新：2026-12-29 20:47（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：同一段錄音在主軌上有好幾份時，分出哪一份是正片、哪些是複製出來的（精華）
import { endOf, type Clip, type Timeline } from "./model";

/** 兩段的來源疊到比較短那段的一半以上＝同一段內容出現兩次；疊一點點是交叉淡化借的聲音。 */
const twice = (a: Clip, b: Clip) => 2 * (Math.min(a.outMs, b.outMs) - Math.max(a.inMs, b.inMs)) >= Math.min(a.outMs - a.inMs, b.outMs - b.inMs);

/** 正片：照成品順序、來源一路往後、沒有重複的那幾段裡，加起來最長的一組。 */
function bodyClips(clips: readonly Clip[]): Set<Clip> {
  const best: number[] = [];
  const from: number[] = [];
  let top = -1;
  clips.forEach((c, i) => {
    let [sum, prev] = [0, -1];
    for (let j = 0; j < i; j++) if (best[j] > sum && clips[j].inMs < c.inMs && clips[j].outMs < c.outMs && !twice(clips[j], c)) [sum, prev] = [best[j], j];
    best.push(sum + c.outMs - c.inMs);
    from.push(prev);
    if (top < 0 || best[i] > best[top]) top = i;
  });
  const out = new Set<Clip>();
  for (let i = top; i >= 0; i = from[i]) out.add(clips[i]);
  return out;
}

/** 沒取名字的一串，正片裡還留著這麼多，才算複製；幾乎沒有的是把那一段搬走。 */
const STILL_THERE = 0.2;

const NONE: ReadonlySet<string> = new Set();
const cache = new WeakMap<readonly Clip[], { mediaId: string; ids: ReadonlySet<string> }>();

/**
 * 主軌上哪些片段是複製出來的一份（放到最前面的精華、又貼了一次的一段），回片段的 id。
 * 正片剪掉的字，精華裡可能還留著：那幾段照樣算精華，不會變成正片。
 * 整段搬到別處、正片裡沒有了的，不是複製。
 */
export function copiesOf(tl: Timeline, mediaId: string): ReadonlySet<string> {
  const row = tl.tracks[0]?.clips ?? [];
  const known = cache.get(row);
  if (known?.mediaId === mediaId) return known.ids;
  const ids = find(row.filter((c) => c.mediaId === mediaId));
  cache.set(row, { mediaId, ids });
  return ids;
}

function find(row: readonly Clip[]): ReadonlySet<string> {
  // 來源一路往後就沒有第二份，最常見，不用再算
  if (row.every((c, i) => !i || (row[i - 1].inMs < c.inMs && row[i - 1].outMs < c.outMs && !twice(row[i - 1], c)))) return NONE;
  const body = bodyClips(row);
  const src = [...body];
  const ids = new Set<string>();
  let group: Clip[] = [];
  const close = () => {
    const len = group.reduce((s, c) => s + c.outMs - c.inMs, 0);
    const there = group.reduce((s, c) => s + src.reduce((n, b) => n + Math.max(0, Math.min(b.outMs, c.outMs) - Math.max(b.inMs, c.inMs)), 0), 0);
    if (group[0]?.name || there >= len * STILL_THERE) for (const c of group) ids.add(c.id);
    group = [];
  };
  for (const c of row) {
    if (body.has(c)) {
      close();
      continue;
    }
    if (group.length && (c.name !== group[0].name || c.startMs > endOf(group[group.length - 1]) + 1)) close();
    group.push(c);
  }
  close();
  return ids;
}
