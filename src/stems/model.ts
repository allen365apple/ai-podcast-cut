// 最後更新：2026-12-28 19:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：分軌錄音的資料（混音加上每支麥克風各一條，各自的名字、音量、靜音）
// 分軌：錄音機除了混好的那一軌，還把每支麥克風各錄一條。這些條跟主錄音一樣長、一起剪，
// 只是各自可以改名、調音量、靜音、獨聽。剪接點只有一份（主軌的片段），所以永遠對得齊。

/** 麥克風那幾條的其中一條。 */
export interface Stem {
  id: string;
  /** 拆出來的音檔（專案媒體清單裡的那一個）。null = 空的聲道，留著沒拿掉。 */
  mediaId: string | null;
  name?: string;
  gainDb?: number;
  muted?: boolean;
  /** 錄音檔裡的第幾聲道（從 1 算）。 */
  channel?: number;
}

export interface Stems {
  /** 混音那一條（主錄音自己）的設定。 */
  mix?: { name?: string; gainDb?: number; muted?: boolean };
  list: Stem[];
}

/** 混音那一條的代號。 */
export const MIX = "mix";

/** 畫面上的一條。 */
export interface Lane {
  id: string;
  /** 波形與聲音從哪個音檔來；空的聲道是 null。 */
  mediaId: string | null;
  /** 使用者取的名字；沒取是空字串。 */
  name: string;
  gainDb: number;
  muted: boolean;
  channel?: number;
}

/** 最大聲也不到這裡的聲道算空的。沒接東西的聲道是完全的 0，接了但沒人講話也有 −60 以上的底噪。 */
export const EMPTY_DB = -60;

export const GAIN = { min: -30, max: 30, step: 0.5 } as const;

/** 混音加上各支麥克風，照畫面由上到下。沒有分軌回空的。 */
export function lanesOf(mediaId: string, s: Stems | null | undefined): Lane[] {
  if (!s?.list.length) return [];
  return [
    { id: MIX, mediaId, name: s.mix?.name ?? "", gainDb: s.mix?.gainDb ?? 0, muted: !!s.mix?.muted },
    ...s.list.map((x) => ({ id: x.id, mediaId: x.mediaId, name: x.name ?? "", gainDb: x.gainDb ?? 0, muted: !!x.muted, ...(x.channel ? { channel: x.channel } : {}) })),
  ];
}

/** 聽得到的是哪幾條：有人按獨聽就只聽那幾條，不然是沒靜音的。空的聲道沒有聲音。 */
export function audible(lanes: readonly Lane[], solo: readonly string[] = []): Lane[] {
  const on = solo.filter((id) => lanes.some((l) => l.id === id));
  return lanes.filter((l) => l.mediaId && (on.length ? on.includes(l.id) : !l.muted));
}

/** 改其中一條。 */
export function patchLane(s: Stems, id: string, p: { name?: string; gainDb?: number; muted?: boolean }): Stems {
  const tidy = <T extends { name?: string; gainDb?: number; muted?: boolean }>(x: T): T => {
    const next = { ...x, ...p };
    if (!next.name) delete next.name;
    if (!next.gainDb) delete next.gainDb;
    if (!next.muted) delete next.muted;
    return next;
  };
  if (id === MIX) return { ...s, mix: tidy(s.mix ?? {}) };
  return { ...s, list: s.list.map((x) => (x.id === id ? tidy(x) : x)) };
}

/** 空的聲道有哪幾條。 */
export const emptyStems = (s: Stems | null | undefined): Stem[] => (s?.list ?? []).filter((x) => !x.mediaId);

/** 拿掉幾條；一條都不剩就是沒有分軌。 */
export function dropStems(s: Stems, ids: readonly string[]): Stems | null {
  const list = s.list.filter((x) => !ids.includes(x.id));
  return list.length ? { ...s, list } : null;
}

type Loose = { [k: string]: unknown };
const obj = (v: unknown): Loose => (v && typeof v === "object" && !Array.isArray(v) ? (v as Loose) : {});
const gain = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v ? Math.max(GAIN.min, Math.min(GAIN.max, v)) : undefined);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 40) : undefined);

/** 專案檔裡的分軌：壞掉的條目丟掉，音檔已經不在清單裡的那一條當成空的。 */
export function readStems(v: unknown, known: (mediaId: string) => boolean): Stems | null {
  const list = obj(v).list;
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  const out: Stem[] = [];
  for (const raw of list) {
    const x = obj(raw);
    if (typeof x.id !== "string" || !x.id || x.id === MIX || seen.has(x.id)) continue;
    seen.add(x.id);
    const [name, gainDb, channel] = [text(x.name), gain(x.gainDb), typeof x.channel === "number" && x.channel >= 1 ? Math.floor(x.channel) : undefined];
    out.push({ id: x.id, mediaId: typeof x.mediaId === "string" && known(x.mediaId) ? x.mediaId : null, ...(name ? { name } : {}), ...(gainDb ? { gainDb } : {}), ...(x.muted === true ? { muted: true } : {}), ...(channel ? { channel } : {}) });
  }
  if (!out.length) return null;
  const m = obj(obj(v).mix);
  const [name, gainDb] = [text(m.name), gain(m.gainDb)];
  const mix = { ...(name ? { name } : {}), ...(gainDb ? { gainDb } : {}), ...(m.muted === true ? { muted: true } : {}) };
  return { ...(Object.keys(mix).length ? { mix } : {}), list: out };
}
