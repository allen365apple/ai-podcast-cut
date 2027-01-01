// 最後更新：2027-01-02 05:37（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：浮著的視窗：四個角都能拉（上面兩個角也可以）
// 版面：媒體、逐字稿、章節、聲音、效果、時間軸、AI 對話都可以拖著換位置。
// 抓著每一塊最上面那一列拖：靠到視窗左右邊、或拖到別塊的左右邊，出現框框時放開就停進去；其他地方放開就浮著。
// 章節、聲音、效果、AI 對話拖到彼此的中間放開，就疊在同一欄、用分頁切換；抓著分頁拖出去就拆開。
// 位置都是算出來的（store/dock.ts 的 arrange），每一塊在畫面裡固定是同一個元件，換位置不會重新載入。
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type PointerEvent, type ReactNode } from "react";
import { GripVertical, PanelRight, PictureInPicture2, X, type LucideIcon } from "lucide-react";
import { useT } from "../i18n";
import { arrange, docked, floated, PANELS, settled, TABBED, targetAt, TIMELINE_MIN, useDock, widened, type Arranged, type Bar, type PanelId } from "../store/dock";
import { useProject } from "../store/project";
import { Icon, IconButton } from "../ui/index";
import Splitter from "./Splitter";

/** 現在畫面上的版面，拖曳時拿來算會停到哪。 */
let live: { a: Arranged; shown: ReadonlySet<PanelId>; W: number; H: number; host: HTMLElement } | null = null;

/** 這些東西上面按下去是在操作它們，不是要拖面板。 */
const BUSY = "button, input, select, textarea, a, [role=slider], [role=switch], [role=radio], [role=menuitem], [data-nodrag]";

/** 要開始拖、拉大小了：AI 助手還沒擺過的話，把現在看到的位置記下來，從那裡開始動。 */
function place() {
  useDock.getState().set((l) => (live ? settled(l, live.W, live.H, live.shown) : l));
  return useDock.getState().layout;
}

function drag(id: PanelId, e: PointerEvent<HTMLElement>): void {
  if (e.button !== 0 || (e.target as Element).closest(BUSY) || !live) return;
  const panel = e.currentTarget.closest<HTMLElement>("[data-panel]");
  if (!panel) return;
  e.preventDefault();
  const host = live.host.getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  const from = { x: e.clientX, y: e.clientY };
  const { set, setDrag, keep } = useDock.getState();
  const start = place();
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
    if (target) set((l) => docked(l, id, target.area, target.index, shown, target.tab));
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
    <span className="grid h-6 w-4 shrink-0 cursor-grab place-items-center text-fg/30 active:cursor-grabbing" title={t("拖曳可以移動\n靠到左右邊、或拖到別塊的旁邊，出現框框就能停進去\n章節、聲音、效果、AI 助手拖到彼此中間，就疊成分頁\n點兩下浮起來或停回去")}>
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

/** 分頁上寫的名字。 */
const TAB_TITLE: Partial<Record<PanelId, string>> = { chapters: "章節", tools: "聲音", effects: "效果", ai: "AI 助手" };

/** 疊在同一欄的那幾塊：按一下換過去，抓著拖出去就拆開（拖到別欄中間是搬過去）。 */
function Tabs({ id, tabs }: { id: PanelId; tabs: readonly PanelId[] }) {
  const t = useT();
  return (
    <div role="tablist" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden" data-testid="dock-tabs">
      {tabs.map((p) => (
        <span
          key={p}
          role="tab"
          tabIndex={p === id ? 0 : -1}
          aria-selected={p === id}
          data-dock-tab={p}
          title={`${t(TAB_TITLE[p] ?? "")}\n${t("抓著拖出去就自己一欄")}`}
          // 分頁上不接「點兩下浮起來」：連按兩下換分頁的時候不會把它彈出去（要浮起來點兩下旁邊的空白）
          onDoubleClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            e.stopPropagation();
            drag(p, e);
          }}
          onClick={() => useDock.getState().raise(p)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") useDock.getState().raise(p);
          }}
          className={`min-w-0 shrink truncate rounded px-2 py-1 text-[13px] font-medium transition-colors duration-150 ${p === id ? "bg-fg/10 text-fg" : "text-fg/55 hover:bg-fg/5 hover:text-fg/85"}`}
        >
          {t(TAB_TITLE[p] ?? "")}
        </span>
      ))}
    </div>
  );
}

/** 面板最上面那一列：抓著拖；children 是關閉鈕前面的按鈕。跟別塊疊在一起時，名字那裡變成分頁。 */
export function DockHeader({ id, title, icon, onClose, closeLabel, children }: { id: PanelId; title: string; icon?: LucideIcon; onClose?: () => void; closeLabel?: string; children?: ReactNode }) {
  const t = useT();
  const tabs = useDock((s) => s.tabs[id]);
  return (
    <header {...dragHandle(id)} className="flex h-9 shrink-0 cursor-grab select-none items-center gap-1 border-b border-fg/8 pl-1 pr-1.5 active:cursor-grabbing">
      <Grip />
      {tabs && tabs.length > 1 ? <Tabs id={id} tabs={tabs} /> : (
        <span className="flex min-w-0 flex-1 items-center gap-1 text-[13px] font-medium text-fg/80">
          {icon && <Icon icon={icon} size={17} className={`shrink-0 ${id === "ai" ? "text-ai" : ""}`} />}
          <span className="min-w-0 truncate">{title}</span>
        </span>
      )}
      {children}
      {onClose && <IconButton icon={X} label={closeLabel ?? t("關閉")} iconSize={15} onClick={onClose} />}
    </header>
  );
}

/** 浮動 ⇄ 固定在右邊。 */
export function PinButton({ id }: { id: PanelId }) {
  const t = useT();
  const float = useDock((s) => s.layout.floating.includes(id));
  const label = float ? t("固定在右邊") : t("變成浮動視窗");
  return <IconButton icon={float ? PanelRight : PictureInPicture2} label={label} iconSize={15} onClick={() => live && useDock.getState().pin(id, live.shown)} data-testid={`pin-${id}`} />;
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
    set((x) => (panel ? widened(x, panel, v) : { ...x, bottomH: Math.round(Math.max(200, Math.min(v, H * 0.75 - 4))) }));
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

/** 浮著的面板從哪裡拉大小：左右兩邊、下面、四個角。上面那一列是拿來拖的，所以上面的角做小一點、只在最外緣。 */
const EDGES = [
  // 邊跟角都往外多 4px：游標差一點點也抓得到，不會點到底下的時間軸
  { at: "e", className: "inset-y-4 -right-1 w-2.5 cursor-ew-resize" },
  { at: "w", className: "inset-y-4 -left-1 w-2.5 cursor-ew-resize" },
  { at: "s", className: "inset-x-4 -bottom-1 h-2.5 cursor-ns-resize" },
  { at: "sw", className: "-bottom-1 -left-1 h-5 w-5 cursor-nesw-resize" },
  { at: "se", className: "-bottom-1 -right-1 h-5 w-5 cursor-nwse-resize" },
  { at: "nw", className: "-left-1.5 -top-1.5 h-3.5 w-3.5 cursor-nwse-resize" },
  { at: "ne", className: "-right-1.5 -top-1.5 h-3.5 w-3.5 cursor-nesw-resize" },
] as const;

/** 浮著的面板拉邊或拉角：拉大拉小。拉左邊的時候右邊不動，拉上面的時候下面不動。 */
function resize(id: PanelId, at: string, e: PointerEvent): void {
  e.preventDefault();
  e.stopPropagation();
  const { set, keep } = useDock.getState();
  const b = place().box[id];
  const r = live?.a.rects[id];
  const [x0, y0, w0, h0] = [r?.left ?? b.x, r?.top ?? b.y, r?.width ?? b.w, r?.height ?? b.h];
  const from = { x: e.clientX, y: e.clientY };
  const [minW, minH] = id === "timeline" ? [420, TIMELINE_MIN] : id === "ai" ? [300, 260] : [240, 160];
  const move = (ev: globalThis.PointerEvent) => {
    const [dx, dy] = [ev.clientX - from.x, ev.clientY - from.y];
    const w = Math.round(at.includes("e") ? Math.max(minW, w0 + dx) : at.includes("w") ? Math.max(minW, Math.min(x0 + w0, w0 - dx)) : w0);
    const x = at.includes("w") ? Math.round(x0 + w0 - w) : x0;
    const h = Math.round(at.includes("s") ? Math.max(minH, h0 + dy) : at.includes("n") ? Math.max(minH, Math.min(y0 + h0, h0 - dy)) : h0);
    const y = at.includes("n") ? Math.round(y0 + h0 - h) : y0;
    set((l) => ({ ...l, box: { ...l.box, [id]: { ...l.box[id], x, y, w, h } } }));
  };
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
  useLayoutEffect(() => useDock.setState({ view: size }), [size]);
  // 疊在一起的有哪些、誰被蓋住：標題列的分頁和右上角的開關要看
  const stacked = JSON.stringify([a.tabs, a.back]);
  useLayoutEffect(() => {
    useDock.setState({ tabs: a.tabs, back: a.back });
  }, [stacked]); // eslint-disable-line react-hooks/exhaustive-deps
  // 剛打開的那一塊翻到最前面，不然開了卻被同一欄別的分頁蓋住
  const was = useRef(shown);
  const opened = useRef(!!useProject.getState().activeMediaId);
  useEffect(() => {
    const before = was.current;
    was.current = shown;
    // 剛開好音檔、面板一起回來的那一次不算：上次看的是哪一頁就還是哪一頁
    const open = !!useProject.getState().activeMediaId;
    const fresh = open && !opened.current;
    opened.current = open;
    if (fresh) return;
    for (const id of shown) if (!before.has(id) && TABBED.has(id)) useDock.getState().raise(id);
  }, [shown]);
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
          // 被同一欄別的分頁蓋住的：留在原位不拆掉（捲到哪、對話內容都還在），只是看不到、點不到
          const behind = a.back.includes(id);
          const front = float && layout.floating[layout.floating.length - 1] !== id ? () => useDock.getState().set((l) => floated(l, id)) : undefined;
          const box = { left: r.left, top: r.top, width: r.width, height: r.height, zIndex: float ? 30 + layout.floating.indexOf(id) : undefined };
          return (
            <Fragment key={id}>
            <section
              data-panel={id}
              data-place={a.place[id]}
              data-behind={behind || undefined}
              aria-hidden={behind || undefined}
              // 浮著的照先後疊：後面碰的在上面
              className={`panel-in absolute flex min-h-0 min-w-0 flex-col ${float ? `overflow-hidden border border-fg/15 bg-panel shadow-2xl ${id === "ai" ? "rounded-xl" : "rounded-md"}` : id === "timeline" ? "" : "overflow-hidden"}`}
              style={{ ...box, visibility: behind ? "hidden" : undefined }}
              onPointerDownCapture={front}
            >
              {panels[id]}
            </section>
            {/* 拉大拉小的邊放在面板外面：放裡面會被圓角切掉，抓到角落反而點到底下的東西 */}
            {float && !behind && (
              <div data-grips={id} className="pointer-events-none absolute" style={box} onPointerDownCapture={front}>
                {EDGES.map((g) => (
                  <span key={g.at} data-nodrag data-edge={g.at} title={g.at.length > 1 ? t("拉這裡調整大小") : undefined} onPointerDown={(e) => resize(id, g.at, e)} className={`pointer-events-auto absolute ${g.className}`} />
                ))}
                <svg aria-hidden viewBox="0 0 8 8" className="absolute bottom-1 right-1 h-2 w-2 text-fg/40" fill="none" stroke="currentColor" strokeLinecap="round">
                  <path d="M7 1 1 7M7 4.5 4.5 7" />
                </svg>
              </div>
            )}
            </Fragment>
          );
        })}
      {a.bars.map((b) => (
        <div key={b.key} className={`absolute flex ${b.axis === "y" ? "flex-col" : ""}`} style={{ left: b.rect.left, top: b.rect.top, width: b.rect.width, height: b.rect.height }}>
          <Splitter axis={b.axis} onPointerDown={(e) => pull(b, e)} />
        </div>
      ))}
      {/* 拖的時候蓋一層：底下的東西不會跟著亮、跳提示 */}
      {drag && <div aria-hidden className="absolute inset-0 z-[59] cursor-grabbing" />}
      {drag?.target && (
        <div aria-hidden data-testid="dock-drop" data-area={drag.target.area} data-tab={drag.target.tab} className="pointer-events-none absolute z-[60] overflow-hidden rounded border border-fg/60 bg-fg/15 transition-[left,top,width,height] duration-150 ease-out motion-reduce:transition-none" style={{ left: drag.target.rect.left, top: drag.target.rect.top, width: drag.target.rect.width, height: drag.target.rect.height }}>
          {/* 疊成分頁：整塊框起來，最上面那一列比較亮（放開之後分頁會出現在這裡） */}
          {drag.target.tab && <div className="h-9 bg-fg/25" />}
        </div>
      )}
      {drag?.ghost && <div aria-hidden data-testid="dock-ghost" className="pointer-events-none absolute z-[61] rounded-md border border-fg/30 bg-fg/[0.06]" style={{ left: drag.ghost.left, top: drag.ghost.top, width: drag.ghost.width, height: drag.ghost.height }} />}
    </div>
  );
}
