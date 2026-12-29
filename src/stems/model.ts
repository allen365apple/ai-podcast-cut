// 最後更新：2026-12-29 21:19（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：每支麥克風可以各自鎖住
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
  /** 鎖住：拆開來修時改不到這一條。剪接點是共用的，剪和搬還是跟著混音；要整個不動是鎖主軌。 */
  locked?: boolean;
  /** 錄音檔裡的第幾聲道（從 1 算）。 */
  channel?: number;
  /** 只改這一條的幾段。 */
  patches?: Patch[];
}

/**
 * 只改其中一條的某一段：靜音，或加減幾 dB。時間是錄音上的毫秒，所以釘在聲音上 ——
 * 之後再怎麼剪、怎麼搬，改過的還是那幾句話。同一段錄音用在兩個地方，兩邊都會是改過的。
 */
export interface Patch {
  startMs: number;
  endMs: number;
  /** null = 這一段靜音。 */
  gainDb: number | null;
}

export interface Stems {
  /** 混音那一條（主錄音自己）的設定。 */
  mix?: { name?: string; gainDb?: number; muted?: boolean; patches?: Patch[] };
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
  locked: boolean;
  channel?: number;
  /** 只改這一條的幾段，依時間排、不重疊。 */
  patches: readonly Patch[];
}

/** 最大聲也不到這裡的聲道算空的。沒接東西的聲道是完全的 0，接了但沒人講話也有 −60 以上的底噪。 */
export const EMPTY_DB = -60;

export const GAIN = { min: -30, max: 30, step: 0.5 } as const;

const NONE: readonly Patch[] = [];

/** 混音加上各支麥克風，照畫面由上到下。沒有分軌回空的。 */
export function lanesOf(mediaId: string, s: Stems | null | undefined): Lane[] {
  if (!s?.list.length) return [];
  return [
    { id: MIX, mediaId, name: s.mix?.name ?? "", gainDb: s.mix?.gainDb ?? 0, muted: !!s.mix?.muted, locked: false, patches: s.mix?.patches ?? NONE },
    ...s.list.map((x) => ({ id: x.id, mediaId: x.mediaId, name: x.name ?? "", gainDb: x.gainDb ?? 0, muted: !!x.muted, locked: !!x.locked, ...(x.channel ? { channel: x.channel } : {}), patches: x.patches ?? NONE })),
  ];
}

/** 聽得到的是哪幾條：有人按獨聽就只聽那幾條，不然是沒靜音的。空的聲道沒有聲音。 */
export function audible(lanes: readonly Lane[], solo: readonly string[] = []): Lane[] {
  const on = solo.filter((id) => lanes.some((l) => l.id === id));
  return lanes.filter((l) => l.mediaId && (on.length ? on.includes(l.id) : !l.muted));
}

/** 改其中一條。 */
export function patchLane(s: Stems, id: string, p: { name?: string; gainDb?: number; muted?: boolean; locked?: boolean }): Stems {
  const tidy = <T extends { name?: string; gainDb?: number; muted?: boolean; locked?: boolean }>(x: T): T => {
    const next = { ...x, ...p };
    if (!next.name) delete next.name;
    if (!next.gainDb) delete next.gainDb;
    if (!next.muted) delete next.muted;
    if (!next.locked) delete next.locked;
    return next;
  };
  if (id === MIX) return { ...s, mix: tidy(s.mix ?? {}) };
  return { ...s, list: s.list.map((x) => (x.id === id ? tidy(x) : x)) };
}

/** 依時間排好，連在一起又改得一樣的併成一段。 */
function joined(list: readonly Patch[]): Patch[] {
  const out: Patch[] = [];
  for (const p of list.filter((x) => x.endMs - x.startMs >= 1).sort((a, b) => a.startMs - b.startMs)) {
    const last = out[out.length - 1];
    if (last && last.endMs === p.startMs && last.gainDb === p.gainDb) last.endMs = p.endMs;
    else out.push({ ...p });
  }
  return out;
}

/** 把 r 這一段改成 v：null 是靜音，數字是加減幾 dB，"clear"（或 0）是回到沒改過。原本蓋到這段的先切掉。 */
export function writePatch(list: readonly Patch[], r: { startMs: number; endMs: number }, v: number | null | "clear"): Patch[] {
  const [a, b] = [Math.round(Math.min(r.startMs, r.endMs)), Math.round(Math.max(r.startMs, r.endMs))];
  if (b - a < 1) return joined(list);
  const out: Patch[] = [];
  for (const p of list) {
    if (p.endMs <= a || p.startMs >= b) out.push(p);
    else {
      if (p.startMs < a) out.push({ ...p, endMs: a });
      if (p.endMs > b) out.push({ ...p, startMs: b });
    }
  }
  const db = typeof v === "number" ? Math.max(GAIN.min, Math.min(GAIN.max, v)) : v;
  if (db !== "clear" && db !== 0) out.push({ startMs: a, endMs: b, gainDb: db });
  return joined(out);
}

/** r 這一段現在是什麼樣子：整段都靜音嗎、開頭那裡加減幾 dB、有沒有任何改過的。 */
export function patchIn(list: readonly Patch[], r: { startMs: number; endMs: number }): { muted: boolean; gainDb: number; any: boolean } {
  const hit = list.filter((p) => p.endMs > r.startMs && p.startMs < r.endMs);
  let at = r.startMs;
  for (const p of hit) if (p.gainDb === null && p.startMs <= at) at = Math.max(at, p.endMs);
  const first = hit.find((p) => p.startMs <= r.startMs);
  return { muted: hit.length > 0 && at >= r.endMs, gainDb: first?.gainDb ?? 0, any: hit.length > 0 };
}

/** 其中一條換一份改過的段落；一段都沒有就不留在檔案裡。 */
export function setPatches(s: Stems, id: string, patches: readonly Patch[]): Stems {
  const put = <T extends { patches?: Patch[] }>(x: T): T => {
    const { patches: _old, ...rest } = x;
    return (patches.length ? { ...rest, patches: [...patches] } : rest) as T;
  };
  if (id === MIX) {
    const mix = put(s.mix ?? {});
    const { mix: _was, ...rest } = s;
    return Object.keys(mix).length ? { ...rest, mix } : rest;
  }
  return { ...s, list: s.list.map((x) => (x.id === id ? put(x) : x)) };
}

/** 靜音在音量曲線裡寫成這麼小（−90 以下播放與輸出都當成完全沒聲音）。 */
const SILENT_DB = -120;
/** 改過的段落頭尾各用這麼長滑過去，才不會「喀」一聲。 */
const RAMP_MS = 6;

/** 從 a dB 滑到 b dB。有一邊是靜音時照音量（不是 dB）等速走，聽起來才是平的淡出。 */
function ramp(from: number, to: number, a: number, b: number): { ms: number; db: number }[] {
  if (a > -90 && b > -90) return [{ ms: from, db: a }, { ms: to, db: b }];
  const out = a <= -90;
  return (out ? [0, 0.1, 0.25, 0.5, 0.75, 1] : [0, 0.25, 0.5, 0.75, 0.9, 1]).map((f) => {
    const g = out ? f : 1 - f;
    return { ms: from + (to - from) * f, db: g <= 0 ? SILENT_DB : (out ? b : a) + 20 * Math.log10(g) };
  });
}

/**
 * 片段讀的是錄音的 [startMs, startMs + lenMs)，這一條在裡面改過的段落 → 音量曲線（毫秒從片段開頭算）。
 * 沒有改過的回空的。滑過去的那一小段放在比較大聲的那一邊，靜音的那段從頭到尾都是靜的。
 */
export function patchPoints(patches: readonly Patch[], startMs: number, lenMs: number): { ms: number; db: number }[] {
  const end = startMs + lenMs;
  const hit = patches.filter((p) => p.endMs > startMs && p.startMs < end);
  if (!hit.length || lenMs <= 0) return [];
  const segs: { a: number; b: number; db: number }[] = [];
  let at = startMs;
  for (const p of hit) {
    const [a, b] = [Math.max(at, p.startMs), Math.min(end, p.endMs)];
    if (b <= a) continue;
    if (a > at) segs.push({ a: at, b: a, db: 0 });
    segs.push({ a, b, db: p.gainDb ?? SILENT_DB });
    at = b;
  }
  if (at < end) segs.push({ a: at, b: end, db: 0 });
  const out = [{ ms: 0, db: segs[0].db }];
  for (let i = 1; i < segs.length; i++) {
    const [p, q] = [segs[i - 1], segs[i]];
    const t = q.a - startMs;
    const loud = p.db > q.db ? p : q;
    const room = Math.min(RAMP_MS, (loud.b - loud.a) / 2);
    for (const x of p.db > q.db ? ramp(t - room, t, p.db, q.db) : ramp(t, t + room, p.db, q.db)) {
      if (x.ms > out[out.length - 1].ms) out.push(x);
      else out[out.length - 1] = { ms: out[out.length - 1].ms, db: x.db };
    }
  }
  const last = segs[segs.length - 1].db;
  if (lenMs > out[out.length - 1].ms) out.push({ ms: lenMs, db: last });
  return out;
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
/** 檔案裡改過的段落：格式不對的丟掉，疊在一起的後面的蓋掉前面的。 */
function patches(v: unknown): Patch[] {
  if (!Array.isArray(v)) return [];
  let out: Patch[] = [];
  for (const raw of v) {
    const x = obj(raw);
    const [a, b, g] = [x.startMs, x.endMs, x.gainDb];
    if (typeof a !== "number" || typeof b !== "number" || !Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b <= a) continue;
    if (g !== null && (typeof g !== "number" || !Number.isFinite(g))) continue;
    out = writePatch(out, { startMs: a, endMs: b }, g);
  }
  return out;
}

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
    const [name, gainDb, channel, fixed] = [text(x.name), gain(x.gainDb), typeof x.channel === "number" && x.channel >= 1 ? Math.floor(x.channel) : undefined, patches(x.patches)];
    out.push({ id: x.id, mediaId: typeof x.mediaId === "string" && known(x.mediaId) ? x.mediaId : null, ...(name ? { name } : {}), ...(gainDb ? { gainDb } : {}), ...(x.muted === true ? { muted: true } : {}), ...(x.locked === true ? { locked: true } : {}), ...(channel ? { channel } : {}), ...(fixed.length ? { patches: fixed } : {}) });
  }
  if (!out.length) return null;
  const m = obj(obj(v).mix);
  const [name, gainDb, fixed] = [text(m.name), gain(m.gainDb), patches(m.patches)];
  const mix = { ...(name ? { name } : {}), ...(gainDb ? { gainDb } : {}), ...(m.muted === true ? { muted: true } : {}), ...(fixed.length ? { patches: fixed } : {}) };
  return { ...(Object.keys(mix).length ? { mix } : {}), list: out };
}
