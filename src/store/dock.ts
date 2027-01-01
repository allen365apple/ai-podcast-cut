// 最後更新：2027-01-02 05:25（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：面板放到別塊的標題上一定疊成分頁，不會因為偏左偏右變成並排
// 版面：媒體、逐字稿、章節、聲音、效果、時間軸、AI 對話七塊各放在哪裡、多寬。個人習慣，存在 localStorage，不進專案檔。
//
// 畫面分成四區加上浮動：最左、最右兩區從上到下佔滿；中間分上排、下排。每一區裡的面板由左到右排。
// 章節、聲音、效果、AI 對話可以疊在同一欄，用分頁切換（groups）；拖開就各佔一欄。
// 這個檔案上半部只算位置（純函式，測得到），下半部才是 store。
import { create } from "zustand";
import { readPlace, useSoundPanel } from "./soundPanel";

/** tools = 聲音那一塊，effects = 效果那一塊（原本是同一塊的兩頁，所以聲音沿用舊名字，舊存檔才對得上）。 */
export type PanelId = "media" | "transcript" | "chapters" | "tools" | "effects" | "timeline" | "ai";
export type Area = "left" | "top" | "bottom" | "right";
export type Place = Area | "float";

export const PANELS: readonly PanelId[] = ["media", "transcript", "chapters", "tools", "effects", "timeline", "ai"];
/** 可以疊在同一欄、用分頁切換的。媒體、逐字稿、時間軸一直是自己一塊。 */
export const TABBED: ReadonlySet<PanelId> = new Set<PanelId>(["chapters", "tools", "effects", "ai"]);
const AREAS: readonly Area[] = ["left", "top", "bottom", "right"];

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Layout {
  /** 每一區由左到右放哪幾塊。關著的也留在裡面，再打開還在原位。 */
  areas: Record<Area, PanelId[]>;
  /** 浮著的；越後面越上層。 */
  floating: PanelId[];
  /** 浮起來之前在哪，點兩下標題就回去。index 是在那一區的第幾個；tab 是原本跟誰疊在一起（回去還是同一欄的分頁）。 */
  home: Partial<Record<PanelId, { area: Area; index: number; tab?: PanelId }>>;
  /** 不是自動撐滿的時候各多寬。 */
  w: Record<PanelId, number>;
  /** 上下兩排都有東西時，下排多高（上排拿剩下的）。 */
  bottomH: number;
  /** 浮著的時候的位置和大小（相對於工具列下面那一整塊）。 */
  box: Record<PanelId, { x: number; y: number; w: number; h: number }>;
  /** 疊在同一欄、用分頁切換的面板；每一組至少兩塊，一塊最多在一組裡，而且都在同一區。 */
  groups: PanelId[][];
  /** 最近翻到前面的分頁，越後面越新：一組裡看得到、最新的那一塊是現在看的那一頁。 */
  front: PanelId[];
}

/** 時間軸太寬，放不進左右兩條直的。 */
export const ALLOWED: Record<PanelId, readonly Place[]> = {
  media: ["left", "top", "bottom", "right", "float"],
  transcript: ["left", "top", "bottom", "right", "float"],
  chapters: ["left", "top", "bottom", "right", "float"],
  tools: ["left", "top", "bottom", "right", "float"],
  effects: ["left", "top", "bottom", "right", "float"],
  timeline: ["top", "bottom", "float"],
  ai: ["left", "top", "bottom", "right", "float"],
};

const W_LIMIT: Record<PanelId, [number, number]> = {
  media: [180, 560],
  transcript: [280, 1400],
  chapters: [240, 760],
  tools: [288, 460],
  effects: [288, 460],
  timeline: [420, 1800],
  ai: [300, 760],
};

/** 時間軸上面那兩列按鈕加上總覽的高度；舊版只記波形那一塊多高，要加上這個才是整個下排。 */
export const TIMELINE_CHROME = 111;

/** 時間軸那一塊至少這麼高：波形 210 加上面的按鈕。 */
export const TIMELINE_MIN = 210 + TIMELINE_CHROME;

/** 上排是媒體、逐字稿、章節，下排是時間軸，聲音、效果和 AI 對話在最右邊（AI 在最外側）；聲音和效果疊在同一欄。 */
export const START: Layout = {
  areas: { left: [], top: ["media", "transcript", "chapters"], bottom: ["timeline"], right: ["tools", "effects", "ai"] },
  floating: [],
  home: {},
  groups: [["tools", "effects"]],
  front: [],
  w: { media: 240, transcript: 520, chapters: 340, tools: 320, effects: 320, timeline: 720, ai: 380 },
  bottomH: 310 + TIMELINE_CHROME,
  box: {
    media: { x: 80, y: 60, w: 300, h: 420 },
    transcript: { x: 160, y: 60, w: 620, h: 520 },
    chapters: { x: 220, y: 60, w: 340, h: 560 },
    tools: { x: 280, y: 60, w: 320, h: 620 },
    effects: { x: 300, y: 80, w: 320, h: 620 },
    timeline: { x: 120, y: 160, w: 1000, h: 440 },
    // −1＝還沒擺過，看當時的畫面放（見 settled）
    ai: { x: -1, y: -1, w: 400, h: 560 },
  },
};

const fit = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const num = (v: unknown, or: number) => (typeof v === "number" && Number.isFinite(v) ? v : or);
const isPanel = (v: unknown): v is PanelId => typeof v === "string" && (PANELS as readonly string[]).includes(v);
export const fitW = (id: PanelId, w: number) => Math.round(fit(w, ...W_LIMIT[id]));

/** 舊版分開存的那幾個值。 */
export interface OldKeys {
  /** aicut:soundPanel */
  sound?: string | null;
  sidebarW?: string | null;
  chaptersW?: string | null;
  soundW?: string | null;
  /** aicut:timelineProH：波形那一塊的高度。 */
  timelineH?: string | null;
}

/**
 * 從 localStorage 還原（純函式）。`raw` 是新的那一份；沒有就照舊版分開存的寬度、高度和聲音面板的位置，
 * 升級之後畫面跟原本一樣。壞掉、缺的、重複的、放錯區的一律補回預設的位置。
 */
export function readLayout(raw: string | null, old: OldKeys = {}): Layout {
  let v: Partial<Layout> | null = null;
  try {
    v = raw ? (JSON.parse(raw) as Partial<Layout>) : null;
  } catch {
    /* 壞掉就當沒存過 */
  }
  const w = { ...START.w };
  const box = { ...START.box };
  let bottomH = START.bottomH;
  const areas: Record<Area, PanelId[]> = { left: [], top: [], bottom: [], right: [] };
  let floating: PanelId[] = [];
  const home: Layout["home"] = {};
  const seen = new Set<PanelId>();
  const take = (list: unknown, ok: (id: PanelId) => boolean): PanelId[] => (Array.isArray(list) ? list.filter((id): id is PanelId => isPanel(id) && ok(id) && !seen.has(id) && !!seen.add(id)) : []);

  if (v && typeof v === "object") {
    for (const a of AREAS) areas[a] = take(v.areas?.[a], (id) => ALLOWED[id].includes(a));
    floating = take(v.floating, () => true);
    for (const id of PANELS) {
      w[id] = fitW(id, num(v.w?.[id], START.w[id]));
      const b = v.box?.[id];
      box[id] = { x: num(b?.x, START.box[id].x), y: num(b?.y, START.box[id].y), w: Math.max(240, num(b?.w, START.box[id].w)), h: Math.max(160, num(b?.h, START.box[id].h)) };
      const h = v.home?.[id];
      if (h && (AREAS as readonly string[]).includes(h.area) && ALLOWED[id].includes(h.area)) home[id] = { area: h.area, index: Math.max(0, Math.round(num(h.index, 0))), ...(isPanel(h.tab) && TABBED.has(h.tab) && TABBED.has(id) && h.tab !== id ? { tab: h.tab } : {}) };
    }
    bottomH = Math.max(120, num(v.bottomH, START.bottomH));
    // 效果是後來才從聲音分出來的：舊存檔沒記它的寬度，就跟聲音一樣寬
    if (v.w?.effects === undefined) w.effects = fitW("effects", w.tools);
  } else {
    const px = (s: string | null | undefined, or: number) => num(s == null ? NaN : parseFloat(s), or);
    w.media = fitW("media", px(old.sidebarW, START.w.media));
    w.chapters = fitW("chapters", px(old.chaptersW, START.w.chapters));
    w.tools = fitW("tools", px(old.soundW, START.w.tools));
    w.effects = fitW("effects", w.tools);
    bottomH = px(old.timelineH, 310) + TIMELINE_CHROME;
    if (old.sound) {
      const o = readPlace(old.sound);
      box.tools = { ...box.tools, x: o.x, y: Math.max(0, o.y - 44), w: w.tools };
      if (o.dock === "left") areas.left = take(["tools"], () => true);
      else if (o.dock === "float") {
        floating = take(["tools"], () => true);
        home.tools = { area: "right", index: 0 };
      }
    }
  }
  // 舊存檔沒有「效果」：跟在聲音後面，畫面和原本（同一塊的兩頁）一樣
  const toolsAt = AREAS.find((a) => areas[a].includes("tools"));
  if (toolsAt && !seen.has("effects") && !!seen.add("effects")) areas[toolsAt] = areas[toolsAt].flatMap((id) => (id === "tools" ? [id, "effects"] : [id]));
  // 沒列到的放回預設的那一區，照預設的先後
  for (const a of AREAS) for (const id of START.areas[a]) if (!seen.has(id) && !!seen.add(id)) areas[a] = [...areas[a], id].sort((x, y) => order(a, x) - order(a, y));
  // 疊在一起的：沒存過（舊存檔）就是聲音和效果一組。每一組要在同一區、排在一起，剩不到兩塊就不算一組
  const grouped = new Set<PanelId>();
  const groups: PanelId[][] = [];
  for (const g of Array.isArray(v?.groups) ? v.groups : START.groups) {
    const list = Array.isArray(g) ? g.filter((id): id is PanelId => isPanel(id) && TABBED.has(id) && !grouped.has(id)) : [];
    const a = AREAS.find((x) => list.some((id) => areas[x].includes(id)));
    const here = a ? areas[a].filter((id) => list.includes(id)) : [];
    if (!a || here.length < 2) continue;
    for (const id of here) grouped.add(id);
    const at = areas[a].indexOf(here[0]);
    const rest = areas[a].filter((id) => !here.includes(id));
    const before = areas[a].slice(0, at).filter((id) => !here.includes(id)).length;
    areas[a] = [...rest.slice(0, before), ...here, ...rest.slice(before)];
    groups.push(here);
  }
  const front = Array.isArray(v?.front) ? [...new Set(v.front.filter(isPanel))] : [];
  return { areas, floating, home, w, bottomH, box, groups, front };
}

/** 這一塊跟誰疊在一起（含自己）；沒疊就只有自己。 */
export function groupOf(l: Layout, id: PanelId): readonly PanelId[] {
  return l.groups.find((g) => g.includes(id)) ?? [id];
}

/** 一區裡看得到的面板，疊在一起的算一格。每格第一塊決定這一格多寬。`skip` 是正在拖的那一塊。 */
function slotsOf(l: Layout, area: Area, shown: ReadonlySet<PanelId>, skip?: PanelId): PanelId[][] {
  const out: PanelId[][] = [];
  const of = new Map<PanelId[], PanelId[]>();
  for (const id of l.areas[area]) {
    if (!shown.has(id) || id === skip) continue;
    const g = l.groups.find((x) => x.includes(id));
    const slot = g && of.get(g);
    if (slot) slot.push(id);
    else {
      const s = [id];
      out.push(s);
      if (g) of.set(g, s);
    }
  }
  return out;
}

/** 一格裡現在看的是哪一頁：最近翻到前面的那塊，都沒翻過就是第一塊。 */
function frontOf(l: Layout, slot: readonly PanelId[]): PanelId {
  return slot.reduce((best, id) => (l.front.lastIndexOf(id) > l.front.lastIndexOf(best) ? id : best));
}

/** 預設裡這一塊排第幾；不在這一區的排在它原本的位置之後。 */
function order(a: Area, id: PanelId): number {
  const i = START.areas[a].indexOf(id);
  return i < 0 ? 99 : i;
}

// ---- 算位置 ----

/** 面板之間可以拉的那條把手有多粗。 */
export const SPLIT = 4;
/** 自動撐滿的那一塊至少這麼寬。 */
const MIN_FILL = 200;
/** 逐字稿撐滿時想留的寬度：扣掉時間和播放鍵，一行還有十幾個字，才讀得下去。 */
const TEXT_FILL = 370;
const MIN_TOP = 120;
/** 浮著的面板最上面那一列的高度。 */
const FLOAT_HEAD = 44;
const MIN_BOTTOM = 200;

/** 浮動的 AI 助手還沒擺過的時候，離旁邊留多少。 */
const AIR = 12;

/**
 * 浮動的 AI 助手第一次出現在哪：蓋在逐字稿右半邊（字從左邊開始，右邊多半是空的），不擋到章節、播放鍵和時間軸。
 * 還沒被拖過、拉過之前每次都照當時的畫面重算（章節晚一點才出現、視窗變大變小都會讓開）；擺過就不動。
 */
export function settled(l: Layout, W: number, H: number, shown: ReadonlySet<PanelId>): Layout {
  if (l.box.ai.x >= 0 || !l.floating.includes("ai") || !shown.has("ai") || !W || !H) return l;
  const a = arrange({ ...l, floating: l.floating.filter((p) => p !== "ai") }, W, H, shown);
  const on = a.place.transcript === "top" ? a.rects.transcript : undefined;
  // 讓開逐字稿最上面那一列按鈕
  const top = on && on.width >= W_LIMIT.ai[0] + 2 * AIR ? { ...on, top: on.top + 28, height: on.height - 28 } : { left: 0, top: 0, width: W, height: a.place.timeline === "bottom" ? a.rects.timeline!.top : H };
  const w = Math.min(START.box.ai.w, top.width - 2 * AIR);
  // 太矮的畫面就不躲時間軸了，不然連對話都看不到
  const h = Math.min(START.box.ai.h, Math.max(top.height - 2 * AIR, Math.min(300, H - 2 * AIR)));
  return { ...l, box: { ...l.box, ai: { x: Math.round(Math.max(0, top.left + top.width - w - AIR)), y: top.top + AIR, w: Math.round(w), h: Math.round(h) } } };
}

/**
 * AI 助手從「一打開就佔右邊一整欄」改成先浮著。自己搬過的人（不在右邊，或跟別塊疊成分頁）不動；
 * 改版之後選過的（`aiPop`）也不動。
 */
export function popped(l: Layout, raw: string | null): Layout {
  try {
    if (raw && (JSON.parse(raw) as { aiPop?: boolean } | null)?.aiPop) return l;
  } catch {
    /* 壞掉就當沒存過 */
  }
  if (l.floating.includes("ai")) return l;
  if (!l.areas.right.includes("ai") || groupOf(l, "ai").length > 1) return l;
  return floated({ ...l, box: { ...l.box, ai: START.box.ai } }, "ai");
}

/** 可以拉的把手。panel 是拉它會改到誰的寬度；null 是上下兩排中間那一條（改下排的高度）。 */
export interface Bar {
  key: string;
  rect: Rect;
  axis: "x" | "y";
  panel: PanelId | null;
  /** 往右（往下）拉是變大 +1，還是變小 −1。 */
  sign: 1 | -1;
}

export interface Arranged {
  rects: Partial<Record<PanelId, Rect>>;
  place: Partial<Record<PanelId, Place>>;
  bars: Bar[];
  /** 中間（左右兩區之間）整塊。 */
  centre: Rect;
  /** 最右邊那一區佔多寬。 */
  rightW: number;
  /** 疊在一起、而且不只一塊看得到的：每一塊 → 同一欄看得到的那幾塊（分頁的順序）。 */
  tabs: Partial<Record<PanelId, PanelId[]>>;
  /** 開著、但被同一欄別的分頁蓋住的（位置和前面那塊一樣，只是看不到）。 */
  back: PanelId[];
}

/** 一排裡誰自動撐滿：時間軸（越寬越好用），沒有就逐字稿，再沒有就最後一塊。 */
export function fillOf(list: readonly PanelId[]): PanelId | undefined {
  return list.includes("timeline") ? "timeline" : list.includes("transcript") ? "transcript" : list[list.length - 1];
}

/** 幾塊擠在 `room` 裡各多寬：先只縮下限以上的部分，連下限都放不下才等比縮。 */
function squeeze(list: readonly PanelId[], w: Layout["w"], room: number): (id: PanelId) => number {
  const sum = list.reduce((n, id) => n + fitW(id, w[id]), 0);
  if (sum <= room) return (id) => fitW(id, w[id]);
  const least = list.reduce((n, id) => n + W_LIMIT[id][0], 0);
  if (room < least) return (id) => Math.floor((fitW(id, w[id]) * room) / sum);
  const k = (room - least) / (sum - least);
  return (id) => Math.floor(W_LIMIT[id][0] + (fitW(id, w[id]) - W_LIMIT[id][0]) * k);
}

/** 每一塊看得到的面板放在哪、多大；`shown` 是現在開著的。座標相對於工具列下面那一整塊。 */
export function arrange(saved: Layout, W: number, H: number, shown: ReadonlySet<PanelId>): Arranged {
  const l = settled(saved, W, H, shown);
  // 疊在一起的算一格，位置用每格第一塊去算，最後再讓同一格的都拿到同一個位置
  const slots: PanelId[][] = [];
  const vis = (a: Area) => {
    const s = slotsOf(l, a, shown);
    slots.push(...s);
    return s.map((x) => x[0]);
  };
  const rects: Arranged["rects"] = {};
  const place: Arranged["place"] = {};
  const bars: Bar[] = [];
  const [L, R] = [vis("left"), vis("right")];
  // 左右兩區：太寬就等比縮，中間至少留一塊能用的
  const sides = [...L, ...R];
  // 左右兩區加起來最多佔六成寬，中間才不會被擠扁
  // 中間有逐字稿的那一排：先留得下逐字稿和旁邊那幾塊最窄的樣子，左右兩區再拿剩下的；但左右兩區也不會被壓到比自己的下限窄
  const need = Math.max(0, ...(["top", "bottom"] as const).map((a) => {
    const list = slotsOf(l, a, shown).map((x) => x[0]);
    return fillOf(list) === "transcript" ? TEXT_FILL + list.reduce((n, id) => n + (id === "transcript" ? 0 : W_LIMIT[id][0] + SPLIT), 0) : 0;
  }));
  const least = sides.reduce((n, id) => n + W_LIMIT[id][0], 0);
  // 每一塊的下限加起來比六成多一點點也給：再窄字就要被切掉了
  const cap = Math.max(Math.round(W * 0.6), Math.min(least, Math.round(W * 0.66)));
  const room = Math.max(0, Math.min(W - MIN_FILL - sides.length * SPLIT, cap, Math.max(least, W - need - sides.length * SPLIT)));
  const sw = squeeze(sides, l.w, room);
  let x0 = 0;
  for (const id of L) {
    rects[id] = { left: x0, top: 0, width: sw(id), height: H };
    place[id] = "left";
    x0 += sw(id);
    bars.push({ key: `left:${id}`, rect: { left: x0, top: 0, width: SPLIT, height: H }, axis: "x", panel: id, sign: 1 });
    x0 += SPLIT;
  }
  let x1 = W;
  for (const id of [...R].reverse()) {
    x1 -= sw(id);
    rects[id] = { left: x1, top: 0, width: sw(id), height: H };
    place[id] = "right";
    x1 -= SPLIT;
    bars.push({ key: `right:${id}`, rect: { left: x1, top: 0, width: SPLIT, height: H }, axis: "x", panel: id, sign: -1 });
  }
  const centre: Rect = { left: x0, top: 0, width: Math.max(0, x1 - x0), height: H };

  const [T, B] = [vis("top"), vis("bottom")];
  const row = (list: PanelId[], area: Area, top: number, height: number) => {
    const fill = fillOf(list)!;
    const fi = list.indexOf(fill);
    const fixed = list.filter((id) => id !== fill);
    const gaps = (list.length - 1) * SPLIT;
    // 逐字稿旁邊的面板先讓到自己的下限，逐字稿還是太窄才一起縮
    const least = fixed.reduce((n, id) => n + W_LIMIT[id][0], 0);
    const text = fill === "transcript" ? Math.max(MIN_FILL, Math.min(TEXT_FILL, centre.width - gaps - least)) : MIN_FILL;
    const avail = Math.max(0, centre.width - gaps - text);
    const fw = squeeze(fixed, l.w, avail);
    let x = centre.left;
    list.forEach((id, i) => {
      const width = id === fill ? Math.max(0, centre.width - gaps - fixed.reduce((n, f) => n + fw(f), 0)) : fw(id);
      rects[id] = { left: x, top, width, height };
      place[id] = area;
      x += width;
      if (i < list.length - 1) {
        // 把手靠自動撐滿的那一側：在它左邊的往右拉變寬，在它右邊的往左拉變寬
        bars.push({ key: `${area}:${i}`, rect: { left: x, top, width: SPLIT, height }, axis: "x", panel: i < fi ? id : list[i + 1], sign: i < fi ? 1 : -1 });
        x += SPLIT;
      }
    });
  };
  if (T.length && B.length) {
    // 視窗變矮時上排至少留四分之一，不會被下排吃光
    // 有時間軸的那一排不能矮到波形看不清楚（跟改版前的下限一樣）
    const minTop = Math.max(T.includes("timeline") ? TIMELINE_MIN : MIN_TOP, Math.round(H * 0.25));
    const minBottom = Math.min(B.includes("timeline") ? TIMELINE_MIN : MIN_BOTTOM, H);
    const bh = Math.round(fit(l.bottomH, minBottom, Math.max(minBottom, H - minTop - SPLIT)));
    const th = Math.max(0, H - bh - SPLIT);
    row(T, "top", 0, th);
    bars.push({ key: "bands", rect: { left: centre.left, top: th, width: centre.width, height: SPLIT }, axis: "y", panel: null, sign: -1 });
    row(B, "bottom", th + SPLIT, bh);
  } else if (T.length) row(T, "top", 0, H);
  else if (B.length) row(B, "bottom", 0, H);

  for (const id of l.floating) {
    if (!shown.has(id)) continue;
    const b = l.box[id];
    const width = Math.min(b.w, W);
    const left = Math.round(fit(b.x, 0, Math.max(0, W - width)));
    // 可以有一部分掉到畫面下面（大小不會被擠扁），但標題那一列要留在畫面裡才抓得回來
    // AI 助手的打字框在最下面，所以整塊都留在畫面裡
    const top = Math.round(fit(b.y, 0, Math.max(0, H - (id === "ai" ? Math.min(b.h, H) : FLOAT_HEAD))));
    rects[id] = { left, top, width, height: Math.min(b.h, H) };
    place[id] = "float";
  }
  const tabs: Arranged["tabs"] = {};
  const back: PanelId[] = [];
  for (const s of slots) {
    if (s.length < 2) continue;
    const top = frontOf(l, s);
    for (const id of s) {
      rects[id] = rects[s[0]];
      place[id] = place[s[0]];
      tabs[id] = s;
      if (id !== top) back.push(id);
    }
  }
  return { rects, place, bars, centre, rightW: W - x1, tabs, back };
}

// ---- 拖到哪裡會停進去 ----

/** 拖到離左右邊這麼近，就停到最左或最右那一區。 */
export const EDGE = 28;
/** 拖到別的面板左右邊這麼近（最多佔它三成寬），就插在它旁邊。 */
export const SNAP = 140;
/** 每一塊最上面標題那一列多高（DockHeader 的 h-9）。 */
const HEADER_H = 36;
/** 上排或下排是空的時候，拖到中間那塊的最上面／最下面這麼高，就停成那一排。 */
export const BAND = 90;

export interface Target {
  area: Area;
  /** 插在那一區「看得到、而且不是自己」的第幾個前面。 */
  index: number;
  /** 預覽框。 */
  rect: Rect;
  /** 有值＝不是插在旁邊，而是跟這一塊疊在同一欄變成分頁。 */
  tab?: PanelId;
}

/** 把 `id` 拖到 (x, y) 放開會停到哪；都不是就回 null（浮著）。座標跟 arrange 的一樣。 */
export function targetAt(x: number, y: number, a: Arranged, l: Layout, shown: ReadonlySet<PanelId>, id: PanelId, W: number, H: number): Target | null {
  const can = (p: Place) => ALLOWED[id].includes(p);
  const vis = (area: Area) => slotsOf(l, area, shown, id);
  const count = (area: Area) => vis(area).reduce((n, s) => n + s.length, 0);
  const w = Math.min(fitW(id, l.w[id]), Math.round(W / 2));
  if (x < EDGE) return can("left") ? { area: "left", index: 0, rect: { left: 0, top: 0, width: w, height: H } } : null;
  if (x > W - EDGE) return can("right") ? { area: "right", index: count("right"), rect: { left: W - w, top: 0, width: w, height: H } } : null;
  const c = a.centre;
  const inCentre = x >= c.left && x <= c.left + c.width;
  const strip = Math.min(180, Math.round(H / 2));
  if (inCentre && can("bottom") && !vis("bottom").length && y > H - BAND) return { area: "bottom", index: 0, rect: { left: c.left, top: H - strip, width: c.width, height: strip } };
  if (inCentre && can("top") && !vis("top").length && y < BAND) return { area: "top", index: 0, rect: { left: c.left, top: 0, width: c.width, height: strip } };
  for (const area of AREAS) {
    // 前面看得到幾塊：插在一格的前面或後面，疊在一起的那一格不會被拆開
    let i = 0;
    for (const slot of vis(area)) {
      const r = a.rects[slot[0]];
      const at = i;
      i += slot.length;
      if (!r || x < r.left || x > r.left + r.width || y < r.top || y > r.top + r.height) continue;
      if (!can(area)) return null;
      // 兩邊都是能疊的就疊成分頁；本來就疊在這一格的不用動
      const tab = TABBED.has(id) && TABBED.has(slot[0]) && !groupOf(l, id).includes(slot[0]) ? { area, index: at + slot.length, rect: r, tab: slot[0] } : null;
      // 放在標題那一列上，不管偏左偏右都是要疊：名字在最左邊，照著名字放的時候不能變成並排
      if (tab && y < r.top + HEADER_H) return tab;
      const snap = Math.min(SNAP, r.width * 0.3);
      const pw = Math.min(w, Math.round(r.width / 2));
      if (x < r.left + snap) return { area, index: at, rect: { left: r.left, top: r.top, width: pw, height: r.height } };
      if (x > r.left + r.width - snap) return { area, index: at + slot.length, rect: { left: r.left + r.width - pw, top: r.top, width: pw, height: r.height } };
      return tab;
    }
  }
  return null;
}

/** 從原本的地方拿掉。 */
function without(l: Layout, id: PanelId): Layout {
  const areas = { ...l.areas };
  for (const a of AREAS) if (areas[a].includes(id)) areas[a] = areas[a].filter((p) => p !== id);
  return { ...l, areas, floating: l.floating.filter((p) => p !== id), groups: l.groups.map((g) => g.filter((p) => p !== id)).filter((g) => g.length > 1) };
}

/**
 * 停進 `area`，排在「看得到的」第 `index` 個前面。不能放的地方不動。
 * 給了 `tab` 就是跟那一塊疊在同一欄變成分頁：排在那一組最後面、寬度跟那一欄一樣、翻到最前面。
 */
export function docked(l: Layout, id: PanelId, area: Area, index: number, shown: ReadonlySet<PanelId>, tab?: PanelId): Layout {
  if (!ALLOWED[id].includes(area)) return l;
  const next = without(l, id);
  const list = next.areas[area];
  if (tab && tab !== id && TABBED.has(id) && TABBED.has(tab) && list.includes(tab)) return stacked(next, id, area, tab, groupOf(next, tab).find((p) => shown.has(p)) ?? tab);
  const seen = list.filter((p) => shown.has(p));
  const [before, prev] = [seen[index], seen[index - 1]];
  const where = (p: PanelId) => groupOf(next, p).map((x) => list.indexOf(x)).filter((i) => i >= 0);
  // 排在一整組（含關著的）前面或後面，不會插進一組的中間；排最後面時緊跟著前一塊，不會跑到關著的面板外側
  const at = before ? Math.min(...where(before)) : prev ? Math.max(...where(prev)) + 1 : list.length;
  return { ...next, areas: { ...next.areas, [area]: [...list.slice(0, at), id, ...list.slice(at)] } };
}

/** 浮起來，放到最上層；記住原本在哪。已經浮著的只是移到最上層（和換位置）。 */
export function floated(l: Layout, id: PanelId, at?: { x: number; y: number }): Layout {
  const from = AREAS.find((a) => l.areas[a].includes(id));
  // 原本跟誰疊在一起也記著：停回去的時候還是同一欄的分頁，不會變成多一欄
  const mate = groupOf(l, id).find((p) => p !== id);
  const home = from ? { ...l.home, [id]: { area: from, index: l.areas[from].indexOf(id), ...(mate ? { tab: mate } : {}) } } : l.home;
  const next = without(l, id);
  return { ...next, home, floating: [...next.floating, id], box: at ? { ...l.box, [id]: { ...l.box[id], x: Math.round(at.x), y: Math.round(at.y) } } : l.box };
}

/** `id`（已經從原本的地方拿掉）疊進 `tab` 那一組：整組一樣寬、翻到最前面。`lead` 是那一欄現在的寬度照誰的。 */
function stacked(next: Layout, id: PanelId, area: Area, tab: PanelId, lead: PanelId, index?: number): Layout {
  const list = next.areas[area];
  const g = groupOf(next, tab);
  const where = g.map((p) => list.indexOf(p));
  // 預設排在那一組最後面；停回去的時候給原本的位置，分頁的順序才不會變（但不會跑出那一組）
  const at = fit(index ?? Infinity, Math.min(...where), Math.max(...where) + 1);
  const all = [...g, id];
  const w = sharedW(all, next.w[lead]);
  return {
    ...next,
    areas: { ...next.areas, [area]: [...list.slice(0, at), id, ...list.slice(at)] },
    groups: [...next.groups.filter((x) => !x.includes(tab)), all],
    w: { ...next.w, ...Object.fromEntries(all.map((p) => [p, w])) },
    front: [...next.front.filter((p) => p !== id), id],
  };
}

/** 疊在一起的幾塊共用一個寬度：夾在每一塊都能接受的範圍裡（聲音最寬 460、AI 對話最寬 760，疊在一起就是 460），換分頁、關掉其中一塊都不會忽寬忽窄。 */
function sharedW(ids: readonly PanelId[], w: number): number {
  const lo = Math.max(...ids.map((p) => W_LIMIT[p][0]));
  const hi = Math.min(...ids.map((p) => W_LIMIT[p][1]));
  return Math.round(fit(w, lo, Math.max(lo, hi)));
}

/** 把這一塊的分頁翻到最前面。 */
export function raised(l: Layout, id: PanelId): Layout {
  return l.front[l.front.length - 1] === id ? l : { ...l, front: [...l.front.filter((p) => p !== id), id] };
}

/** 拉寬度：疊在一起的每一塊都記同一個寬度，換分頁、拆開的時候不會忽寬忽窄。 */
export function widened(l: Layout, id: PanelId, w: number): Layout {
  const g = groupOf(l, id);
  const v = sharedW(g, w);
  return { ...l, w: { ...l.w, ...Object.fromEntries(g.map((p) => [p, v])) } };
}

/** 浮著的停回原本的地方（沒記到就回預設那一區）。 */
export function homed(l: Layout, id: PanelId): Layout {
  const def = AREAS.find((a) => START.areas[a].includes(id))!;
  const h = l.home[id] ?? { area: def, index: START.areas[def].indexOf(id) };
  const next = without(l, id);
  const list = next.areas[h.area];
  if (h.tab && TABBED.has(id) && list.includes(h.tab)) return stacked(next, id, h.area, h.tab, h.tab, h.index);
  const at = Math.min(h.index, list.length);
  return { ...next, areas: { ...next.areas, [h.area]: [...list.slice(0, at), id, ...list.slice(at)] } };
}

// ---- 用說的調大小 ----

export const SIZES = ["wider", "narrower", "taller", "shorter", "reset"] as const;
export type Size = (typeof SIZES)[number];
/** 一次調多少。 */
const STEP = 1.2;

/**
 * 把一塊調大、調小或恢復原本（跟拉把手改的是同樣的值）。自動撐滿的那一塊（逐字稿、時間軸）自己沒有寬度，
 * 變寬就是旁邊的都讓一點。回字串＝做不到：full 從上到下佔滿、沒有高度可調；limit 已經到底；none 畫面還沒排好。
 */
export function resized(l: Layout, id: PanelId, how: Size, W: number, H: number, shown: ReadonlySet<PanelId>): Layout | "full" | "limit" | "none" {
  const a = arrange(l, W, H, shown);
  const [r, place] = [a.rects[id], a.place[id]];
  if (!W || !H || !r || !place) return "none";
  const tall = how === "taller" || how === "shorter";
  const k = how === "wider" || how === "taller" ? STEP : 1 / STEP;
  const row = [...slotsOf(l, place === "bottom" ? "bottom" : "top", shown)].map((s) => s[0]);
  const lead = a.tabs[id]?.[0] ?? id;
  const fills = (place === "top" || place === "bottom") && fillOf(row) === lead;
  /** 撐滿的那一塊旁邊，拉得動的那幾塊。 */
  const beside = fills ? [...new Set([...row, ...slotsOf(l, "left", shown).map((s) => s[0]), ...slotsOf(l, "right", shown).map((s) => s[0])])].filter((p) => p !== lead) : [];
  const both = !!a.bars.find((b) => b.key === "bands");
  let next = l;
  if (how === "reset") {
    if (place === "float") next = { ...l, box: { ...l.box, [id]: { ...l.box[id], w: START.box[id].w, h: START.box[id].h } } };
    else {
      for (const p of fills ? beside : [id]) next = widened(next, p, START.w[p]);
      if (both && (place === "top" || place === "bottom")) next = { ...next, bottomH: START.bottomH };
    }
  } else if (place === "float") {
    const min = id === "timeline" ? { w: 420, h: TIMELINE_MIN } : { w: 240, h: 160 };
    const at = settled(l, W, H, shown).box;
    next = { ...l, box: { ...at, [id]: { ...at[id], ...(tall ? { h: Math.round(fit(r.height * k, min.h, H)) } : { w: Math.round(fit(r.width * k, min.w, W)) }) } } };
  } else if (tall) {
    if (!both || place === "left" || place === "right") return "full";
    const bottom = a.bars.find((b) => b.key === "bands")!.rect.top;
    const h = place === "bottom" ? r.height * k : H - SPLIT - bottom * k;
    next = { ...l, bottomH: Math.round(fit(h, 200, H * 0.75 - SPLIT)) };
  } else if (fills) for (const p of beside) next = widened(next, p, (a.rects[p]?.width ?? l.w[p]) / k);
  else next = widened(l, id, r.width * k);
  const now = arrange(next, W, H, shown).rects[id]!;
  const change = tall ? now.height - r.height : how === "reset" ? Math.abs(now.width - r.width) + Math.abs(now.height - r.height) : now.width - r.width;
  return (how === "reset" ? change > 0 : k > 1 ? change > 3 : change < -3) ? next : "limit";
}

// ---- store ----

/** 拖曳中：外框跟著游標走的位置，以及放開會停到哪。 */
export interface DragState {
  id: PanelId;
  ghost: Rect | null;
  target: Target | null;
}

interface DockStore {
  layout: Layout;
  drag: DragState | null;
  set: (fn: (l: Layout) => Layout) => void;
  setDrag: (d: DragState | null) => void;
  /** 浮著的停回去，停著的浮起來。 */
  flip: (id: PanelId) => void;
  /** AI 助手標題列那一顆：浮著的固定到最右邊，固定著的變回浮動（回到上次浮著的地方）。 */
  pin: (id: PanelId, shown: ReadonlySet<PanelId>) => void;
  /** 版面回到預設。 */
  reset: () => void;
  /** 記住現在的版面。 */
  keep: () => void;
  /** 現在畫面上疊在一起的（arrange 算的；DockLayout 放進來，標題列的分頁和右上角的開關要看）。 */
  tabs: Arranged["tabs"];
  /** 開著、但被同一欄別的分頁蓋住的。 */
  back: PanelId[];
  /** 現在整塊有多大（DockLayout 量的）；還沒畫出來是 0。 */
  view: { w: number; h: number };
  /** 把這一塊的分頁翻到最前面。 */
  raise: (id: PanelId) => void;
}

const KEY = "aicut:layout";
const stored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

export const useDock = create<DockStore>((set, get) => ({
  layout: popped(readLayout(stored(KEY), { sound: stored("aicut:soundPanel"), sidebarW: stored("aicut:sidebarW"), chaptersW: stored("aicut:chaptersW"), soundW: stored("aicut:soundW"), timelineH: stored("aicut:timelineProH") }), stored(KEY)),
  drag: null,
  tabs: {},
  back: [],
  view: { w: 0, h: 0 },
  raise: (id) => {
    const was = get().layout;
    const layout = raised(was, id);
    if (layout === was) return;
    set({ layout });
    get().keep();
  },
  set: (fn) => set((s) => ({ layout: fn(s.layout) })),
  setDrag: (drag) => set({ drag }),
  flip: (id) => {
    set((s) => ({ layout: s.layout.floating.includes(id) ? homed(s.layout, id) : floated(s.layout, id) }));
    get().keep();
  },
  pin: (id, shown) => {
    set((s) => ({ layout: s.layout.floating.includes(id) ? docked(s.layout, id, "right", Infinity, shown) : floated(s.layout, id) }));
    get().keep();
  },
  reset: () => {
    set({ layout: popped(readLayout(null), null) });
    get().keep();
  },
  keep: () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...get().layout, aiPop: true }));
    } catch {
      /* 存不了就算了 */
    }
  },
}));

/** 右上角的開關要不要亮：開著，而且沒被同一欄別的分頁蓋住。 */
export const inFront = (id: PanelId, open: boolean): boolean => open && !useDock.getState().back.includes(id);

/** 右上角的開關按下去：關著就打開；開著但被別的分頁蓋住就翻到前面；已經在前面才關掉。 */
export function flipPanel(id: PanelId, open: boolean, setOpen: (v: boolean) => void): void {
  const { back, raise } = useDock.getState();
  if (open && back.includes(id)) raise(id);
  else setOpen(!open);
}

// 「叫聲音／效果出來」（自動調整、套效果的時候）：已經開著、被別的分頁蓋住的也要翻到前面
useSoundPanel.subscribe((s, p) => {
  if (s.nonce !== p.nonce) useDock.getState().raise(s.tab === "effect" ? "effects" : "tools");
});
