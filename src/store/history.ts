// 最後更新：2026-12-31 04:10（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：復原紀錄存在這台電腦的瀏覽器裡，重新整理之後還退得回去
// 存在 IndexedDB：同一次寫入裡共用的物件只存一份，幾十步的時間軸不會變成幾十倍大。
// 不進專案檔。放回去之前先對：開回來的剪輯跟紀錄裡哪一步之後的樣子一模一樣，才從那一步接；都對不上就不用。
import { sideFrom, useEdits, type Kept, type Patch } from "./edits";

/** 重新整理之後最多退得回這麼多步。更早的靠「回到舊版本」。 */
export const KEEP_STEPS = 60;
const SAVE_MS = 400;
/** 留幾集的紀錄。 */
const KEEP_FILES = 8;

type Stored = Omit<Patch, "side"> & { side?: Kept; ai?: string | true };
export interface History {
  mediaId: string;
  at: number;
  steps: Stored[];
}

/** 哪一步是 AI 哪一則回覆做的，由對話那邊告訴這裡（這裡不能 import 對話，會繞回來）。 */
export interface Tags {
  read: (p: object) => string | true | undefined;
  back: (steps: { patch: object; ai: string | true }[]) => void;
}
let tags: Tags = { read: () => undefined, back: () => {} };
export const setTags = (t: Tags): void => void (tags = t);

/** 從最新的往回收。改到剪輯以外的東西、又說不出怎麼換回去的那一步，退到它就停。 */
export function pack(past: readonly Patch[], mediaId: string): Stored[] {
  const out: Stored[] = [];
  for (let i = past.length - 1; i >= 0 && out.length < KEEP_STEPS; i--) {
    const { side, ...p } = past[i];
    const kept = side ? (side.keep?.() ?? null) : undefined;
    if (p.mediaId !== mediaId || kept === null) break;
    const ai = tags.read(past[i]);
    out.unshift({ ...p, ...(kept ? { side: kept } : {}), ...(ai ? { ai } : {}) });
  }
  return out;
}

/** 欄位順序不同、沒寫的欄位，都算一樣。 */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, y]) => y !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? "";
}

type Now = Patch["after"];
/** 現在的樣子是紀錄裡哪一步之後：回那一步以前（含）的，對不上回空的。 */
export function unpack(steps: readonly Stored[], now: Now, mediaId: string): { patch: Patch; ai?: string | true }[] {
  const want = canon(now);
  let n = steps.length;
  while (n > 0 && canon(steps[n - 1].after) !== want) n--;
  const out: { patch: Patch; ai?: string | true }[] = [];
  for (const { side, ai, ...p } of steps.slice(0, n)) {
    const back = side ? sideFrom(mediaId, side) : undefined;
    // 這一步不知道怎麼換回去了：從它後面開始才算數
    if (back === null) out.length = 0;
    else out.push({ patch: { ...p, ...(back ? { side: back } : {}) }, ...(ai ? { ai } : {}) });
  }
  return out;
}

const ask = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
let db: Promise<IDBDatabase> | null = null;
function box(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  db ??= new Promise((ok, no) => {
    const r = indexedDB.open("aicut", 1);
    r.onupgradeneeded = () => void r.result.createObjectStore("history", { keyPath: "mediaId" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  return db.then((x) => x.transaction("history", mode).objectStore("history"));
}

async function write(mediaId: string): Promise<void> {
  const steps = pack(useEdits.getState().past, mediaId);
  const s = await box("readwrite");
  s.put({ mediaId, at: Date.now(), steps } satisfies History);
  const all = await ask(s.getAllKeys());
  if (all.length <= KEEP_FILES) return;
  const list = ((await ask(s.getAll())) as History[]).sort((a, b) => b.at - a.at);
  for (const x of list.slice(KEEP_FILES)) s.delete(x.mediaId);
}

const nowOf = (id: string): Now => {
  const s = useEdits.getState();
  return { timeline: s.timelines[id] ?? null, effects: s.effects[id] ?? [], markers: s.markers[id] ?? [], sections: s.sections[id] ?? [], sound: s.sounds[id] ?? null, stems: s.stems[id] ?? null };
};

/** 剪輯放回來之後接著做：把上次的復原紀錄接回去。已經又動手剪了就不接。 */
export async function bringBack(mediaId: string): Promise<void> {
  if (typeof indexedDB === "undefined" || useEdits.getState().past.length) return;
  try {
    const h = (await ask((await box("readonly")).get(mediaId))) as History | undefined;
    if (!h || !Array.isArray(h.steps) || useEdits.getState().past.length) return;
    const list = unpack(h.steps, nowOf(mediaId), mediaId);
    if (!list.length) return;
    // 先告訴對話哪幾步是它的，畫面重畫的時候卡片上的「復原」才會一起回來
    tags.back(list.flatMap((x) => (x.ai ? [{ patch: x.patch, ai: x.ai }] : [])));
    useEdits.setState({ past: list.map((x) => x.patch) });
  } catch {
    /* 讀不到就跟以前一樣：從現在開始記 */
  }
}

/** 每次修改後記一份。回傳拆除函式。 */
export function installHistory(): () => void {
  if (typeof indexedDB === "undefined") return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const un = useEdits.subscribe((s, was) => {
    if (s.past === was.past) return;
    // 全部退光的時候紀錄是空的，要從剛才那一筆才知道是哪一集
    const id = (s.past[s.past.length - 1] ?? was.past[was.past.length - 1])?.mediaId;
    if (!id) return;
    clearTimeout(timer);
    timer = setTimeout(() => void write(id).catch(() => {}), SAVE_MS);
  });
  return () => {
    un();
    clearTimeout(timer);
  };
}
