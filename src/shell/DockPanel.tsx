// 最後更新：2026-12-28 21:56（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：面板在原位放開不算搬、時間軸有高度下限、浮動視窗不被擠扁、停靠預覽改成中性色
// 版面：媒體、逐字稿、章節、聲音／效果、時間軸五塊都可以拖著換位置。
// 抓著每一塊最上面那一列拖：靠到視窗左右邊、或拖到別塊的左右邊，出現框框時放開就停進去；其他地方放開就浮著。
// 位置都是算出來的（store/dock.ts 的 arrange），每一塊在畫面裡固定是同一個元件，換位置不會重新載入。
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type PointerEvent, type ReactNode } from "react";
import { GripVertical, X } from "lucide-react";
import { useT } from "../i18n";
import { arrange, docked, fitW, floated, PANELS, targetAt, TIMELINE_MIN, useDock, type Arranged, type Bar, type PanelId } from "../store/dock";
import { Icon, IconButton } from "../ui/index";
import Splitter from "./Splitter";

/** 現在畫面上的版面，拖曳時拿來算會停到哪。 */
let live: { a: Arranged; shown: ReadonlySet<PanelId>; W: number; H: number; host: HTMLElement } | null = null;

/** 這些東西上面按下去是在操作它們，不是要拖面板。 */
const BUSY = "button, input, select, textarea, a, [role=slider], [role=switch], [role=radio], [role=menuitem], [data-nodrag]";

function drag(id: PanelId, e: PointerEvent<HTMLElement>): void {
  if (e.button !== 0 || (e.target as Element).closest(BUSY) || !live) return;
  const panel = e.currentTarget.closest<HTMLElement>("[data-panel]");
  if (!panel) return;
  e.preventDefault();
  const host = live.host.getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  const from = { x: e.clientX, y: e.clientY };
  const { set, setDrag, keep } = useDock.getState();
  const start = useDock.getState().layout;
  const floating = start.floating.includes(id);
  // 停著的拖出來會變成浮著的大小：外框就畫那麼大，抓的位置照比例換算，放開時游標還在標題上
  const gw = floating ? box.width : Math.min(start.box[id].w, live.W);
  const gh = floating ? box.height : Math.min(start.box[id].h, live.H);
  const [dx, dy] = [(e.clientX - box.left) * (gw / box.width), e.clientY - box.top];
  let moved = false;
  const spot = (ev: globalThis.PointerEvent) => ({ x: ev.clientX - host.left - dx, y: ev.clientY - host.top - dy });
  const aim = (ev: globalThis.PointerEvent) => (live ? targetAt(ev.clientX - host.left, ev.clientY - host.top, live.a, useDock.getState().layout, live.shown, id, live.W, live.H) : null);
  // 停著的面板還在自己原本的範圍裡放開＝沒有要搬：手滑一下不會浮起來。要靠到視窗邊得拖得夠遠才算（最左那塊的標題本來就貼著邊）
  const far = (ev: globalThis.PointerEvent) => Math.hypot(ev.clientX - from.x, ev.clientY - from.y) >= 40;
  const home = (ev: globalThis.PointerEvent) => !floating && ev.clientX >= box.left && ev.clientX <= box.right && ev.clientY >= box.top && ev.clientY <= box.bottom && !(far(ev) && aim(ev));
  const move = (ev: globalThis.PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
    moved = true;
    if (!live) return;
    if (home(ev)) return setDrag(null);
    const at = spot(ev);
    const target = aim(ev);
    // 浮著的直接跟著走；停著的先留在原位，只有外框跟著游標，放開才真的搬（逐字稿、時間軸搬一次很重）
    if (floating) set((l) => floated(l, id, at));
    setDrag({ id, target, ghost: floating || target ? null : { left: at.x, top: at.y, width: gw, height: gh } });
  };
  const up = (ev: globalThis.PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
    setDrag(null);
    if (!moved || !live || ev.type === "pointercancel" || home(ev)) return;
    const shown = live.shown;
    // 放開的那一點再算一次，不靠最後一次移動
    const target = aim(ev);
    if (target) set((l) => docked(l, id, target.area, target.index, shown));
    else set((l) => floated(l, id, spot(ev)));
    keep();
  };
  document.body.style.userSelect = "none";
  document.body.style.cursor = "grabbing";
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/** 綁在每一塊最上面那一列：抓著拖、點兩下浮起來或停回去。 */
export function dragHandle(id: PanelId): Pick<HTMLAttributes<HTMLElement>, "onPointerDown" | "onDoubleClick"> & { "data-dock-handle": PanelId } {
  return {
    "data-dock-handle": id,
    onPointerDown: (e) => drag(id, e),
    onDoubleClick: (e) => {
      if (!(e.target as Element).closest(BUSY)) useDock.getState().flip(id);
    },
  };
}

/** 標題前面那個「可以抓」的小記號，說明寫在這裡。 */
export function Grip() {
  const t = useT();
  return (
    <span className="grid h-6 w-4 shrink-0 cursor-grab place-items-center text-fg/30 active:cursor-grabbing" title={t("拖曳可以移動\n靠到左右邊、或拖到別塊的旁邊，出現框框就能停進去\n點兩下浮起來或停回去")}>
      <Icon icon={GripVertical} size={14} />
    </span>
  );
}

/** 章節、聲音／效果這種有關閉鈕的面板的外框。 */
export function DockFrame({ label, testid, children }: { label: string; testid: string; children: ReactNode }) {
  return (
    <aside data-testid={testid} aria-label={label} className="flex min-h-0 w-full flex-1 flex-col bg-panel">
      {children}
    </aside>
  );
}

/** 面板最上面那一列：抓著拖；children 是關閉鈕前面的按鈕。 */
export function DockHeader({ id, title, onClose, children }: { id: PanelId; title: string; onClose?: () => void; children?: ReactNode }) {
  const t = useT();
  return (
    <header {...dragHandle(id)} className="flex h-9 shrink-0 cursor-grab select-none items-center gap-1 border-b border-fg/8 pl-1 pr-1.5 active:cursor-grabbing">
      <Grip />
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-fg/80">{title}</span>
      {children}
      {onClose && <IconButton icon={X} label={t("關閉")} iconSize={15} onClick={onClose} />}
    </header>
  );
}

/** 拉把手：改某一塊的寬度，或下排的高度。 */
function pull(b: Bar, e: PointerEvent): void {
  e.preventDefault();
  const { set, keep } = useDock.getState();
  const l = useDock.getState().layout;
  const start = b.axis === "x" ? e.clientX : e.clientY;
  // 被擠小的時候，從畫面上實際的大小開始拉，不然要先拉一大段才有反應
  const H = live?.H ?? Infinity;
  const from = b.panel ? live?.a.rects[b.panel]?.width || l.w[b.panel] : live ? H - b.rect.top - b.rect.height : l.bottomH;
  const move = (ev: globalThis.PointerEvent) => {
    const v = from + b.sign * ((b.axis === "x" ? ev.clientX : ev.clientY) - start);
    const panel = b.panel;
    set((x) => (panel ? { ...x, w: { ...x.w, [panel]: fitW(panel, v) } } : { ...x, bottomH: Math.round(Math.max(200, Math.min(v, H * 0.75 - 4))) }));
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    keep();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  document.body.style.cursor = b.axis === "x" ? "col-resize" : "row-resize";
  document.body.style.userSelect = "none";
}

/** 浮著的面板右下角：拉大拉小。 */
function resize(id: PanelId, e: PointerEvent): void {
  e.preventDefault();
  e.stopPropagation();
  const { set, keep } = useDock.getState();
  const b = useDock.getState().layout.box[id];
  const r = live?.a.rects[id];
  const [w0, h0] = [r?.width ?? b.w, r?.height ?? b.h];
  const from = { x: e.clientX, y: e.clientY };
  const move = (ev: globalThis.PointerEvent) => set((l) => ({ ...l, box: { ...l.box, [id]: { ...l.box[id], w: Math.round(Math.max(id === "timeline" ? 420 : 240, w0 + ev.clientX - from.x)), h: Math.round(Math.max(id === "timeline" ? TIMELINE_MIN : 160, h0 + ev.clientY - from.y)) } } }));
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    document.body.style.userSelect = "";
    keep();
  };
  document.body.style.userSelect = "none";
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/**
 * 工具列下面那一整塊。`panels` 的每一個元素要固定是同一個（用 useMemo），拉寬度、拖別塊的時候才不會跟著重畫。
 * `shown` 是現在開著的那幾塊。
 */
export function DockLayout({ shown, panels }: { shown: ReadonlySet<PanelId>; panels: Record<PanelId, ReactNode> }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const layout = useDock((s) => s.layout);
  const drag = useDock((s) => s.drag);
  const a = useMemo(() => arrange(layout, size.w, size.h, shown), [layout, size, shown]);
  useLayoutEffect(() => {
    live = ref.current ? { a, shown, W: size.w, H: size.h, host: ref.current } : null;
    return () => void (live = null);
  }, [a, shown, size]);
  // 右下角的提示訊息要讓開最右邊那一區
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--dock-right", `${a.rightW}px`);
    return () => void root.style.removeProperty("--dock-right");
  }, [a.rightW]);

  return (
    <div ref={ref} data-dock-all className="relative min-h-0 flex-1 overflow-hidden">
      {size.w > 0 &&
        PANELS.map((id) => {
          const r = a.rects[id];
          if (!r) return null;
          const float = a.place[id] === "float";
          return (
            <section
              key={id}
              data-panel={id}
              data-place={a.place[id]}
              // 浮著的照先後疊：後面碰的在上面
              className={`absolute flex min-h-0 min-w-0 flex-col ${float ? "overflow-hidden rounded-md border border-fg/15 bg-panel shadow-2xl" : id === "timeline" ? "" : "overflow-hidden"}`}
              style={{ left: r.left, top: r.top, width: r.width, height: r.height, zIndex: float ? 30 + layout.floating.indexOf(id) : undefined }}
              onPointerDownCapture={float && layout.floating[layout.floating.length - 1] !== id ? () => useDock.getState().set((l) => floated(l, id)) : undefined}
            >
              {panels[id]}
              {float && <span data-nodrag title={t("拉這裡調整大小")} onPointerDown={(e) => resize(id, e)} className="absolute bottom-0 right-0 z-10 h-3.5 w-3.5 cursor-nwse-resize" />}
            </section>
          );
        })}
      {a.bars.map((b) => (
        <div key={b.key} className={`absolute flex ${b.axis === "y" ? "flex-col" : ""}`} style={{ left: b.rect.left, top: b.rect.top, width: b.rect.width, height: b.rect.height }}>
          <Splitter axis={b.axis} onPointerDown={(e) => pull(b, e)} />
        </div>
      ))}
      {/* 拖的時候蓋一層：底下的東西不會跟著亮、跳提示 */}
      {drag && <div aria-hidden className="absolute inset-0 z-[59] cursor-grabbing" />}
      {drag?.target && <div aria-hidden data-testid="dock-drop" data-area={drag.target.area} className="pointer-events-none absolute z-[60] rounded-sm border border-fg/60 bg-fg/15" style={{ left: drag.target.rect.left, top: drag.target.rect.top, width: drag.target.rect.width, height: drag.target.rect.height }} />}
      {drag?.ghost && <div aria-hidden data-testid="dock-ghost" className="pointer-events-none absolute z-[61] rounded-md border border-fg/30 bg-fg/[0.06]" style={{ left: drag.ghost.left, top: drag.ghost.top, width: drag.ghost.width, height: drag.ghost.height }} />}
    </div>
  );
}
