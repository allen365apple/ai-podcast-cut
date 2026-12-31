// 最後更新：2026-12-31 04:57（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：記住 AI 每一則回覆把復原紀錄變成怎樣，復原和拿回來才會一模一樣
// 一則回覆不一定只有「多做了幾步」：請它復原的時候，它是把以前的步驟退掉。
// 所以兩邊都記：退掉了哪幾筆（off）、多做了哪幾筆（on）。復原這一則＝拿掉 on、把 off 做回來；再套用剛好反過來。
import { useEdits, wasUndone, type Patch } from "./edits";

export interface Turn {
  /** 動手之前，留在原地的最上面那一筆。null = 那時候什麼都沒做過；undefined = 不知道（太久以前，沒存到）。 */
  base: Patch | null | undefined;
  /** 退掉的，由舊到新。 */
  off: Patch[];
  /** 多做的（或重做回來的），由舊到新。 */
  on: Patch[];
  /** 中間使用者自己也改了：分不開，就不能整則復原。 */
  mixed?: boolean;
}

type Stack = readonly Patch[];
const topOf = (x: Stack): Patch | null => x[x.length - 1] ?? null;
export const newTurn = (stack: Stack): Turn => ({ base: topOf(stack), off: [], on: [] });

/** 復原紀錄從 was 變成 now：哪幾筆不見了、哪幾筆是多的。認的是同一筆，不是第幾筆（紀錄滿了會從前面丟）。 */
function moved(was: Stack, now: Stack): { base: Patch | null; gone: Patch[]; fresh: Patch[] } {
  const has = new Set(now);
  let k = was.length;
  while (k > 0 && !has.has(was[k - 1])) k--;
  const base = was[k - 1] ?? null;
  return { base, gone: was.slice(k), fresh: now.slice(base ? now.indexOf(base) + 1 : 0) };
}

/** 它又用了一個工具：接在這一則後面。 */
export function extend(turn: Turn, was: Stack, now: Stack): Turn {
  const { base, gone, fresh } = moved(was, now);
  if (!gone.length && !fresh.length) return turn;
  if (!turn.off.length && !turn.on.length) return { base, off: gone, on: fresh };
  // 上一個工具做完之後，最上面換過了：中間有人動過
  let mixed = turn.mixed || topOf(was) !== (topOf(turn.on) ?? turn.base ?? null);
  let below = turn.base;
  const on = [...turn.on];
  const off = [...turn.off];
  for (const p of [...gone].reverse()) {
    if (on.length) mixed ||= on.pop() !== p;
    else off.unshift(p);
  }
  if (gone.length && !on.length && !mixed) below = base;
  for (const p of fresh) {
    // 剛退掉的又做回來，等於沒動
    if (!on.length && off[0] === p) below = off.shift()!;
    else on.push(p);
  }
  return { base: below, off, on, ...(mixed ? { mixed: true } : {}) };
}

/** 等了一陣子才做完的工具自己說做了哪幾筆：等的時候別人也可能在改，不能用前後差算。 */
export function extendWith(turn: Turn, made: readonly Patch[], now: Stack): Turn {
  const list = made.filter((p) => now.includes(p));
  if (!list.length) return turn;
  const at = now.indexOf(list[0]);
  const together = list.every((p, i) => now[at + i] === p) && at + list.length === now.length;
  return together ? extend(turn, now.slice(0, at), now) : { ...turn, on: [...turn.on, ...list], mixed: true };
}

const SAME = ["timeline", "effects", "markers", "sections", "sound", "stems"] as const;
/** 剪輯現在是不是就是這個樣子（同一份東西，不是長得像）。 */
function isNow(x: Patch, side: "before" | "after"): boolean {
  const s = useEdits.getState();
  const id = x.mediaId;
  const now = { timeline: s.timelines[id], effects: s.effects[id], markers: s.markers[id], sections: s.sections[id], sound: s.sounds[id], stems: s.stems[id] };
  return SAME.every((k) => (now[k] ?? null) === (x[side][k] ?? null) || (Array.isArray(x[side][k]) && !(x[side][k] as unknown[]).length && !(now[k] as unknown[] | undefined)?.length));
}
const endsWith = (x: Stack, list: Stack) => list.length <= x.length && list.every((p, i) => x[x.length - list.length + i] === p);

/** 最上面剛好是 list；list 是空的就看留在原地的那一筆。 */
const onTop = (turn: Turn, list: Stack, past: Stack): boolean => (list.length ? endsWith(past, list) : turn.base !== undefined && topOf(past) === turn.base);
const some = (t: Turn): boolean => !t.mixed && !!(t.on.length || t.off.length);

/** 這一則還能不能一次復原：之後又改過東西就不行，免得連新改的一起退掉。 */
export const canBack = (t: Turn | undefined, past: Stack): boolean => !!t && some(t) && onTop(t, t.on, past) && (t.on.length ? isNow(topOf(t.on)!, "after") : isNow(t.off[0], "before"));
/** 復原之後還能不能再套用。 */
export const canAgain = (t: Turn | undefined, past: Stack): boolean => !!t && some(t) && onTop(t, t.off, past) && !t.on.some((p) => past.includes(p)) && (t.on.length ? isNow(t.on[0], "before") : isNow(topOf(t.off)!, "after"));

/** 復原整則／再套用整則。能不能做先問上面兩個。 */
export const goBack = (t: Turn): void => useEdits.getState().shift(t.on, t.off);
export const goAgain = (t: Turn): void => useEdits.getState().shift(t.off, t.on);

/** 只有它這次新做的（不是把以前的做回來）。 */
export const freshOf = (t: Turn): Patch[] => t.on.filter((p) => !wasUndone(p));

type Stacks = { past: Stack; future: Stack };
/** 復原紀錄動了之後，這一則是「還在」還是「已復原」。看不出來、跟它無關就回 null。 */
export function stateAfter(t: Turn, now: Stacks, was: Stacks): "on" | "off" | null {
  if (!t.on.length && !t.off.length) return null;
  const past = new Set(now.past);
  const before = new Set(was.past);
  const touched = t.on.some((p) => past.has(p) !== before.has(p)) || t.off.some((p) => past.has(p) !== before.has(p));
  if (!touched) return null;
  // 只拿回來一半也不能寫「已復原」
  if (stateNow(t, now.past) === "on") return "on";
  // 紀錄滿了被丟掉、清掉某個錄音，不算復原
  const future = new Set(now.future);
  return was.past.every((p) => past.has(p) || future.has(p)) ? "off" : null;
}
/** 剛開回來的時候：看紀錄停在哪裡。 */
export function stateNow(t: Turn, past: Stack): "on" | "off" | null {
  const has = new Set(past);
  if (t.on.length + t.off.length === 0) return null;
  return !t.on.some((p) => has.has(p)) && t.off.every((p) => has.has(p)) ? "off" : "on";
}
