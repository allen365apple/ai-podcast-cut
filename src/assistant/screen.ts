// 最後更新：2026-12-31 05:29（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：按鈕用上面看得到的字叫它；每一列都有的那顆，沒說哪一列就不亮
// 給 AI 助手講「按哪裡」用。沒有手寫的清單：按鈕讀畫面上真的有的，☰ 讀指令註冊表，右鍵選單讀登記的那一份，
// 所以加了按鈕不用回來改這裡。只看、只指，從來不替人按。
import { menuPaths, type MenuPath } from "../commands/menuModel";
import { t as tr } from "../i18n";
import { rightClicks } from "../ui/rightClick";
import { splitTip } from "../ui/tip";
import { PANEL, showPanel, shown } from "./panels";

export interface Spot {
  /** 再找一次用的：`cmd:按鈕的指令`、`btn:區域|名字|哪一列`、`item:☰ 裡的指令`、`menu:哪一種右鍵|項目`。 */
  key: string;
  name: string;
  /** 按鈕上寫的字跟它的全名不一樣時的全名（「上架」的「上架台」）；兩個都找得到。 */
  full?: string;
  /** 在哪一塊（畫面上的名字）。 */
  area: string;
  /** 怎麼到：「☰ → 檔案 → 儲存專案」「在逐字稿的字上按右鍵 → 修正這個字…」。按鈕沒有。 */
  path?: string;
  /** 同一種按鈕每一列都有的：是哪一列。 */
  row?: string;
  keys?: string;
  tip?: string;
  /** 滑鼠移上去才會出現。 */
  hover?: true;
  /** 圖示長什麼樣子（lucide 的英文名），畫面上沒有字的才有。 */
  icon?: string;
  /** 現在的樣子：開著、關著、選到什麼、不能按。 */
  now?: string;
  el?: HTMLElement;
}

// ---- 讀畫面 ----

const CONTROLS = "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=switch], [role=slider], [role=checkbox], [role=radio]";
/** 不算按鈕的：打開著的選單（☰ 和右鍵另外讀）、對話內容、標記（一個一個的，右鍵那邊有寫）。 */
const NOT = "[role=menu], [role=log], [data-marker], [data-point-ring]";
/** 提示裡寫了滑鼠怎麼用的地方（拖曳、點兩下）：不是按鈕，但也是「怎麼做」。 */
const GRABBY = /grab|resize|text|pointer|crosshair/;

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const first = (s: string) => splitTip(s).name.replace(/\s+/g, " ").trim();

/** 看得到嗎：沒被蓋住、沒收起來。滑鼠移上去才出現的（透明）也算。 */
function visible(el: HTMLElement): boolean {
  if (el.closest("[data-behind], [inert]")) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
}

/** 透明的：自己，或上面三層。 */
function ghost(el: HTMLElement): boolean {
  let x: HTMLElement | null = el;
  for (let i = 0; x && i < 4; i++, x = x.parentElement) if (Number(getComputedStyle(x).opacity) < 0.05) return true;
  return false;
}

/** 表單的一列：標籤不一定綁在欄位上，往上找最近的那一個。 */
function labelOf(el: HTMLElement): string {
  const own = (el as HTMLInputElement).labels?.[0];
  if (own) return clean(own.textContent);
  let x = el.parentElement;
  for (let i = 0; x && i < 4; i++, x = x.parentElement) {
    const l = x.querySelector("label");
    if (l) return clean(l.textContent);
  }
  return "";
}

function nameOf(el: HTMLElement): string {
  const field = el.matches("input, select, textarea");
  const text = field ? "" : clean(el.innerText);
  // 逐字稿每一句前面的時間：字只有時間，它是做什麼的寫在提示裡
  const own = el.getAttribute("aria-label") || (/^[\d:.]+$/.test(text) && el.title ? "" : text) || el.getAttribute("title") || (field ? labelOf(el) || el.getAttribute("placeholder") : "") || "";
  const group = el.getAttribute("role") === "radio" ? el.closest("[role=radiogroup]")?.getAttribute("aria-label") : null;
  const name = first(own);
  return group && name ? `${first(group)}：${name}` : name;
}

function areaOf(el: HTMLElement): { key: string; name: string } {
  const dialog = el.closest<HTMLElement>("[role=dialog]");
  if (dialog) {
    const name = dialog.getAttribute("aria-label") || clean(dialog.querySelector("[data-title]")?.textContent) || tr("打開的視窗");
    return { key: `dialog:${name}`, name: tr("「{name}」視窗", { name }) };
  }
  const panel = el.closest<HTMLElement>("[data-panel]")?.dataset.panel;
  const hit = Object.values(PANEL).find((x) => x.id === panel);
  if (hit) return { key: hit.id, name: tr("「{name}」那一塊", { name: tr(hit.name) }) };
  return el.closest("[data-area=top]") ? { key: "top", name: tr("最上面那一列") } : { key: "other", name: tr("畫面上") };
}

function stateOf(el: HTMLElement): string {
  const out: string[] = [];
  const on = el.getAttribute("aria-pressed") ?? el.getAttribute("aria-checked") ?? el.getAttribute("aria-selected");
  if (on === "true") out.push("開著");
  else if (on === "false" && el.getAttribute("role") !== "radio" && el.getAttribute("role") !== "tab") out.push("關著");
  if (el instanceof HTMLSelectElement) out.push(`現在是「${clean(el.selectedOptions[0]?.textContent)}」，可以選：${[...el.options].slice(0, 12).map((o) => clean(o.textContent)).join("／")}`);
  else if (el instanceof HTMLInputElement && el.type === "checkbox") out.push(el.checked ? "勾著" : "沒勾");
  else if (el instanceof HTMLInputElement && el.type === "range") out.push(`拉桿，現在 ${el.getAttribute("aria-valuetext") ?? el.value}`);
  if (el.matches(":disabled, [aria-disabled=true]")) out.push("現在不能按");
  return out.join("，");
}

/** 右半、上半……：講給新手聽的大概位置。 */
function sideOf(el: HTMLElement): string {
  const r = el.getBoundingClientRect();
  const [x, y] = [(r.left + r.width / 2) / window.innerWidth, (r.top + r.height / 2) / window.innerHeight];
  return `${x < 0.33 ? "左" : x > 0.67 ? "右" : "中間"}${y < 0.33 ? "上" : y > 0.67 ? "下" : ""}`;
}

/** 畫面上現在看得到的每一顆按鈕、每一個欄位。 */
export function buttons(): Spot[] {
  if (typeof document === "undefined") return [];
  return [...document.querySelectorAll<HTMLElement>(CONTROLS)].flatMap((el): Spot[] => {
    if (el.closest(NOT) || !visible(el)) return [];
    const { key, name: area } = areaOf(el);
    const full = nameOf(el);
    const seen = el.matches("input, select, textarea") || !el.hasAttribute("aria-label") ? "" : clean(el.innerText);
    const name = seen && seen.length <= 12 && !/^[\d:.\s]+$/.test(seen) && !el.closest("[data-row-name]") ? seen : full;
    const cmd = el.dataset.cmd;
    const row = el.closest<HTMLElement>("[data-row-name]")?.dataset.rowName;
    const tip = splitTip([el.getAttribute("aria-label"), el.getAttribute("title")].map((x) => x ?? "").sort((a, b) => b.length - a.length)[0]);
    const bare = !clean(el.innerText) && !el.matches("input, select, textarea");
    const icon = bare ? /lucide-([a-z0-9-]+)/.exec(el.querySelector("svg")?.getAttribute("class")?.replace(/\blucide\b(?!-)/, "") ?? "")?.[1] : undefined;
    const now = stateOf(el);
    return [
      {
        key: cmd ? `cmd:${cmd}` : `btn:${key}|${name}|${row ?? ""}`,
        name,
        ...(name === full ? {} : { full }),
        area: `${area}（${sideOf(el)}）`,
        el,
        ...(row ? { row } : {}),
        ...(tip.keys ? { keys: tip.keys } : {}),
        ...(tip.more ? { tip: clean(tip.more).slice(0, 60) } : {}),
        ...(ghost(el) ? { hover: true as const } : {}),
        ...(icon ? { icon } : {}),
        ...(now ? { now } : {}),
      },
    ];
  });
}

/** 沒有按鈕、要用滑鼠拖或點兩下的地方。 */
function gestures(): Spot[] {
  if (typeof document === "undefined") return [];
  return [...document.querySelectorAll<HTMLElement>("[data-panel] [title], [data-dock-all] > * [title]")].flatMap((el): Spot[] => {
    const more = el.title.includes("\n");
    if (!more || el.matches(CONTROLS) || el.closest(`${CONTROLS}, ${NOT}`) || !visible(el) || !GRABBY.test(getComputedStyle(el).cursor)) return [];
    const { key, name: area } = areaOf(el);
    const tip = splitTip(el.title);
    return [{ key: `btn:${key}|${tip.name}|`, name: tip.name, area: `${area}（${sideOf(el)}）`, tip: clean(tip.more).slice(0, 60), el }];
  });
}

const fromMenu = (p: MenuPath): Spot => ({ key: `item:${p.id}`, name: p.labels[p.labels.length - 1], area: tr("左上角的 ☰ 選單"), path: ["☰", ...p.labels].join(" → "), ...(p.shortcut ? { keys: p.shortcut } : {}), ...(p.why ? { now: `現在不能用：${p.why}` } : p.on === undefined ? {} : { now: p.on ? "開著" : "關著" }) });

function fromRightClick(): Spot[] {
  return rightClicks().flatMap(([id, m]) =>
    m.items().flatMap((it): Spot[] => {
      if (it.separator || !it.label) return [];
      const name = String(it.label);
      const kids = typeof it.children === "function" ? it.children() : it.children;
      return [{ key: `menu:${id}|${name}`, name, area: m.where, path: `${tr("在{where}按右鍵", { where: m.where })} → ${name}`, ...(it.shortcut ? { keys: it.shortcut } : {}), ...(kids?.length ? { tip: kids.map((k) => (typeof k.label === "string" ? k.label : "")).filter(Boolean).join("／") } : {}) }];
    }),
  );
}

/** 現在做得到的全部：畫面上的按鈕、☰ 選單、右鍵選單。 */
export const everything = (): Spot[] => [...buttons(), ...gestures(), ...menuPaths().map(fromMenu), ...fromRightClick()];

// ---- 找 ----

const plain = (s: string) => s.toLowerCase().replace(/[\s…・，、：:「」（）()/／.→☰]/g, "");

/** 名字對得上的排前面；同一件事好幾個地方都有（按鈕和選單），都列。 */
export function match(list: readonly Spot[], q: string): Spot[] {
  const want = plain(q);
  if (!want) return [];
  const score = (s: Spot): number => {
    if (s.key === q || s.key === `cmd:${q}` || s.key === `item:${q}`) return 5;
    const name = plain(s.name);
    const full = plain(s.full ?? "");
    if (name === want || full === want || plain(`${s.name}${s.row ?? ""}`) === want) return 4;
    if (s.path && plain(s.path) === want) return 4;
    if (name.includes(want) || full.includes(want)) return 3;
    if (name.length > 1 && want.includes(name)) return 2;
    return plain(`${s.tip ?? ""}${s.path ?? ""}${s.row ?? ""}`).includes(want) ? 1 : 0;
  };
  return list
    .map((s, i) => ({ s, i, n: score(s) }))
    .filter((x) => x.n)
    .sort((a, b) => b.n - a.n || Number(!b.s.path) - Number(!a.s.path) || a.i - b.i)
    .map((x) => x.s);
}

/** 找到的裡面要亮哪一個。每一列都有的同一顆，沒說是哪一列就不挑：亮錯列比不亮糟。 */
export function onRow(hits: readonly Spot[], row: string): { spot: Spot | null; rows: string[] } {
  const rows = [...new Set(hits.flatMap((s) => (s.name === hits[0].name && s.row ? [s.row] : [])))];
  const want = plain(row);
  if (want && rows.length) {
    const has = (s: Spot) => !!s.row && (plain(s.row).includes(want) || want.includes(plain(s.row)));
    return { spot: hits.find((s) => s.row && plain(s.row) === want) ?? hits.find(has) ?? null, rows };
  }
  return { spot: hits[0].row && rows.length > 1 ? null : hits[0], rows };
}

// ---- 講 ----

/** 一個地方講成一行。 */
export function lineOf(s: Spot): string {
  const notes = [s.full ?? "", s.icon ? `圖示 ${s.icon}` : "", s.keys ? `快捷鍵 ${s.keys}` : "", s.hover ? "滑鼠移到那一列上才會出現" : "", s.now ?? "", s.tip ?? ""].filter(Boolean).join("；");
  return `${s.path ?? s.name ?? ""}${notes ? `（${notes}）` : ""}`;
}

/** 整份對照：一塊一塊列，同名的每一列都有就併成一行。 */
export function guideText(list: readonly Spot[]): string {
  const areas = new Map<string, { s: Spot; rows: string[] }[]>();
  for (const one of list) {
    // 名字就是那一列自己（章節清單、章節名條）：點的是那一列，不用一列一列列
    const s = one.row && one.name.includes(one.row) ? { ...one, name: "點那一列", tip: undefined } : one;
    const at = s.path ? s.area : s.area.replace(/（[^（）]*）$/, "");
    const here = areas.get(at) ?? areas.set(at, []).get(at)!;
    const same = here.find((x) => x.s.name === s.name && !x.s.path === !s.path && (!s.path || x.s.path === s.path));
    if (!same) here.push({ s, rows: s.row ? [s.row] : [] });
    else if (s.row && !same.rows.includes(s.row)) same.rows.push(s.row);
  }
  return [...areas]
    .map(([area, items]) => `【${area}】\n${items.map(({ s, rows }) => `${lineOf(s) || "（沒有名字的按鈕）"}${rows.length ? `〔${rows.slice(0, 3).join("、")}${rows.length > 3 ? `…共 ${rows.length} 列` : ""} ${rows.length > 1 ? "每一列都有" : "那一列"}〕` : ""}`).join("\n")}`)
    .join("\n\n");
}

/** 「在哪裡、怎麼按」講成一句，畫在「帶我去」的卡片上，也給 AI 照著講。 */
export function howTo(s: Spot): string {
  const where = s.path ?? [s.area, s.row ? tr("「{name}」那一列", { name: s.row }) : ""].filter(Boolean).join(" · ");
  return [where, s.hover ? tr("滑鼠移到那一列上才會出現") : "", s.keys ? s.keys : ""].filter(Boolean).join(" · ");
}

// ---- 帶他過去 ----

const RING_MS = 3600;
let ring: { stop: () => void } | null = null;

/** 亮一圈，幾秒後自己不見。畫在最上面，不動到那顆按鈕自己。 */
function glow(el: Element): void {
  ring?.stop();
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  const box = document.createElement("div");
  box.dataset.pointRing = "";
  box.className = "point-ring";
  document.body.append(box);
  // 滑鼠移上去才出現的：亮的時候也要看得到
  el.setAttribute("data-point", "");
  let raf = 0;
  const place = () => {
    const r = el.getBoundingClientRect();
    box.style.display = el.isConnected && r.width ? "" : "none";
    Object.assign(box.style, { left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
    raf = requestAnimationFrame(place);
  };
  place();
  const stop = () => {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    box.remove();
    el.removeAttribute("data-point");
    ring = null;
  };
  const timer = setTimeout(stop, RING_MS);
  ring = { stop };
}

const frame = () => new Promise<void>((done) => setTimeout(done, 60));
/** 等畫面上長出來。 */
async function appear(find: () => Element | null | undefined): Promise<Element | null> {
  for (let i = 0; i < 15; i++) {
    const el = find();
    if (el) return el;
    await frame();
  }
  return null;
}

/** 打開 ☰，一層一層點開，亮最後那一項（不按它）。 */
async function openMenuAt(p: MenuPath): Promise<boolean> {
  const bar = document.querySelector<HTMLElement>('[data-testid="menubar"]');
  if (!bar) return false;
  if (bar.getAttribute("aria-expanded") !== "true") bar.click();
  for (const [i, id] of p.steps.entries()) {
    const el = await appear(() => document.querySelector(`[role=menu] [data-cmd="${CSS.escape(id)}"]`));
    if (!(el instanceof HTMLElement)) return false;
    if (i === p.steps.length - 1) glow(el);
    else el.click();
  }
  return true;
}

/**
 * 帶使用者到那裡，亮一下。不替他按：選單打開到那一項就停，右鍵選單只亮要在哪裡按。
 * 那一塊面板關著就先打開。找不到回 false。
 */
export async function goTo(key: string): Promise<boolean> {
  if (typeof document === "undefined") return false;
  if (key.startsWith("menu:")) {
    const el = rightClicks().find(([id]) => id === key.slice(5).split("|")[0])?.[1].el();
    if (el) glow(el);
    return !!el;
  }
  const area = key.split("|")[0].slice(4);
  const panel = key.startsWith("btn:") && Object.values(PANEL).find((x) => x.id === area);
  if (panel && document.querySelector(`[data-panel="${panel.id}"]:not([data-behind])`) === null) showPanel(panel.id, true);
  const find = () => buttons().find((s) => s.key === key)?.el ?? gestures().find((s) => s.key === key)?.el;
  const now = key.startsWith("item:") ? null : find();
  if (now) {
    glow(now);
    return true;
  }
  // 視窗變窄、按鈕收掉了：同一個指令在 ☰ 裡一樣找得到
  const inMenu = /^(cmd|item):/.test(key) && menuPaths().find((p) => p.id === key.replace(/^\w+:/, ""));
  if (inMenu) return openMenuAt(inMenu);
  const el = panel ? await appear(find) : null;
  if (el) glow(el);
  return !!el;
}

/** 關著的那幾塊：裡面有什麼現在讀不到，要先打開。 */
export const closedPanels = (): { panel: string; name: string }[] => {
  const on = shown();
  return Object.entries(PANEL).flatMap(([panel, x]) => (on.has(x.id) ? [] : [{ panel, name: x.name }]));
};
