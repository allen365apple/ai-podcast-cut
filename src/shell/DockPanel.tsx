// 最後更新：2026-12-28 21:17（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：章節、聲音／效果可以拖到最左、最右、逐字稿右邊，或浮著
// 可以拖著換位置的面板共用的外框：章節、聲音／效果都用這一份。
// 抓著標題拖：離開原位就浮起來；靠到視窗左右邊、或拖到逐字稿右邊，出現框框時放開就停進去。
import { Fragment, useEffect, useRef, type PointerEvent, type ReactNode } from "react";
import { GripVertical, X } from "lucide-react";
import { useT } from "../i18n";
import { ORDER, useDock, zoneAt, type Dock, type PanelId, type Rect, type Zone } from "../store/dock";
import { Icon, IconButton } from "../ui/index";
import Splitter from "./Splitter";
import { useResizable } from "./useResizable";

/** 工具列的高度；浮動時不能蓋住它。 */
const TOP = 44;

export interface Sizing {
  storageKey: string;
  initial: number;
  min: number;
  max: number | (() => number);
}

const rectOf = (sel: string): DOMRect | null => document.querySelector(sel)?.getBoundingClientRect() ?? null;

/** 放開之後會佔的位置（預覽框）。 */
function landing(zone: Zone, id: PanelId, w: number): Rect {
  const all = rectOf("[data-dock-all]");
  const top = all?.top ?? TOP;
  const height = window.innerHeight - top;
  if (zone === "left") return { left: 0, top, width: w, height };
  if (zone === "right") return { left: window.innerWidth - w, top, width: w, height };
  const row = rectOf("[data-dock-row]");
  const main = rectOf("[data-dock-main]");
  // 聲音排在章節左邊（貼著逐字稿），章節排在最右邊
  const right = id === "tools" && main ? main.right : (row?.right ?? window.innerWidth);
  return { left: Math.max(0, right - w), top: row?.top ?? top, width: w, height: row?.height ?? height };
}

function drag(id: PanelId, e: PointerEvent<HTMLElement>): void {
  if (e.button !== 0 || (e.target as Element).closest("button")) return;
  e.preventDefault();
  const box = e.currentTarget.closest("aside")!.getBoundingClientRect();
  const [dx, dy] = [e.clientX - box.left, e.clientY - box.top];
  const from = { x: e.clientX, y: e.clientY };
  const { place, setDrag, keep } = useDock.getState();
  let moved = false;
  const move = (ev: globalThis.PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
    moved = true;
    place(id, {
      dock: "float",
      x: Math.round(Math.max(0, Math.min(window.innerWidth - box.width, ev.clientX - dx))),
      y: Math.round(Math.max(TOP, Math.min(window.innerHeight - 120, ev.clientY - dy))),
    });
    // 這一塊已經浮起來了，量到的是它不在原位時的版面
    const row = rectOf("[data-dock-row]");
    const main = rectOf("[data-dock-main]");
    const zone = row && main ? zoneAt(ev.clientX, ev.clientY, window.innerWidth, row, main.right) : null;
    setDrag(id, zone ? { zone, rect: landing(zone, id, box.width) } : null);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    document.body.style.userSelect = "";
    const { drop } = useDock.getState();
    if (drop) place(id, { dock: drop.zone });
    setDrag(null);
    if (moved) keep();
  };
  document.body.style.userSelect = "none";
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/**
 * 面板的外框。停著的時候旁邊有一條可以拉寬度的把手；浮著的時候是有陰影的小視窗。
 * `tall`：浮著的時候固定這麼高（內容會跟著撐滿的面板用，例如章節）；不給就照內容的高度。
 */
export function DockFrame({ id, at, sizing, label, testid, tall, children }: { id: PanelId; at: Dock; sizing: Sizing; label: string; testid: string; tall?: number; children: ReactNode }) {
  const { x, y } = useDock((s) => s.spots[id]);
  // 把手在面板靠逐字稿的那一邊：停在左邊的往右拉是變寬，其他的往左拉是變寬
  const size = useResizable({ ...sizing, axis: "x", invert: at !== "left" });
  const float = at === "float";
  const edge = float ? "fixed z-30 overflow-hidden rounded-md border border-fg/15 shadow-2xl" : "";
  const top = `clamp(${TOP}px, ${y}px, calc(100vh - 120px))`;
  const room = `calc(100vh - ${Math.max(TOP, y) + 8}px)`;
  return (
    <>
      {!float && at !== "left" && <Splitter axis="x" onPointerDown={size.onPointerDown} />}
      <aside
        data-testid={testid}
        data-dock={at}
        aria-label={label}
        className={`flex min-h-0 shrink-0 flex-col bg-panel ${edge}`}
        style={{ width: size.size, ...(float ? { left: `clamp(0px, ${x}px, calc(100vw - ${size.size}px))`, top, maxHeight: room, ...(tall ? { height: `min(${tall}px, ${room})` } : {}) } : {}) }}
      >
        {children}
      </aside>
      {at === "left" && <Splitter axis="x" onPointerDown={size.onPointerDown} />}
    </>
  );
}

/** 面板最上面那一列：抓著拖、點兩下浮起來或停回去；children 是關閉鈕前面的按鈕。 */
export function DockHeader({ id, title, onClose, children }: { id: PanelId; title: string; onClose: () => void; children?: ReactNode }) {
  const t = useT();
  return (
    <header
      onPointerDown={(e) => drag(id, e)}
      onDoubleClick={(e) => {
        if (!(e.target as Element).closest("button")) useDock.getState().flip(id);
      }}
      data-dock-handle={id}
      className="flex h-9 shrink-0 cursor-grab select-none items-center gap-1 border-b border-fg/8 pl-1.5 pr-1.5 active:cursor-grabbing"
    >
      <span className="flex min-w-0 flex-1 items-center gap-1" title={t("拖曳可以移動\n靠到左右邊、或拖到逐字稿右邊，出現框框就能停進去\n點兩下浮起來或停回去")}>
        <Icon icon={GripVertical} size={14} className="shrink-0 text-fg/35" />
        <span className="truncate text-[13px] font-medium text-fg/80">{title}</span>
      </span>
      {children}
      <IconButton icon={X} label={t("關閉")} iconSize={15} onClick={onClose} />
    </header>
  );
}

/** 拖曳中、放開會停進去的地方。 */
export function DropPreview() {
  const drop = useDock((s) => s.drop);
  if (!drop) return null;
  const { rect, zone } = drop;
  return <div aria-hidden data-testid="dock-drop" data-zone={zone} className="pointer-events-none fixed z-20 rounded-sm border-2 border-accent bg-accent/15" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} />;
}

/**
 * 一個停靠區：依固定順序放停在這裡、而且開著的面板。`render` 回 null 就是那一塊現在沒開。
 * 最右邊那一區佔多寬寫進 `--dock-right`，右下角的提示訊息才不會被蓋住。
 */
export function DockSlot({ zone, render }: { zone: Dock; render: (id: PanelId, at: Dock) => ReactNode }) {
  const spots = useDock((s) => s.spots);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (zone !== "right" || !el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--dock-right", `${el.offsetWidth}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--dock-right");
    };
  }, [zone]);
  const list = ORDER[zone].filter((id) => spots[id].dock === zone).map((id) => <Fragment key={id}>{render(id, zone)}</Fragment>);
  if (zone === "float") return <>{list}</>;
  return (
    <div ref={ref} data-dock-zone={zone} className="flex min-h-0 shrink-0">
      {list}
    </div>
  );
}
