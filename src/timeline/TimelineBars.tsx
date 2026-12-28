// 最後更新：2026-12-29 07:49（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：播放列固定排成一行：左邊剪輯、中間播放、右邊檢視；窄的時候少用的幾顆收進「…」
import { useLayoutEffect, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import { commandToMenuItem } from "../commands/menuModel";
import { command, useCommandTick } from "../commands/registry";
import { useT } from "../i18n";
import { MonitorControls, PlayControls } from "../preview/TransportBar";
import { dragHandle, Grip } from "../shell/DockPanel";
import { IconButton } from "../ui/index";
import MenuPanel, { type MenuItem } from "../ui/MenuPanel";
import SelectionBar, { Line } from "./SelectionBar";
import { EditTools, ViewTools } from "./TimelineToolbar";

/**
 * 時間軸那一塊多寬，決定哪些按鈕留在列上。只看寬度，不看有沒有選東西、是不是在快轉：
 * 選取、播放的時候版面不會變，按鈕不會跑。越少用的越先收：
 * 縮放拉桿 → 縮小／放大 → 磁吸、自動接合、畫面跟隨、加軌 → 響度表和總長。
 * 復原、切、剪掉、交叉淡化、上色、播放、時間、符合畫面一直都在。
 */
export const TIERS = { slider: 1400, zoom: 1240, toggles: 1090, meter: 960 } as const;

/** 選取之後接出來的那排：位置比這個窄，就先把字收掉、按鈕留著。 */
const SELECTION_ROOMY = 360;
/** 播放鍵擺正中間的前提：左邊還留得下這麼寬給選取那排。留不下就讓右邊只佔自己要的寬度，多的都給左邊。 */
const SELECTION_MIN = 210;

/** 收進「…」的那幾個指令。 */
const MORE = { zoom: ["view.zoomOut", "view.zoomIn"], toggles: ["view.snap", "edit.autoJoin", "view.follow", "edit.addTrack"] } as const;

/** 「…」：列上放不下的那幾顆。在列上看得到的不會出現在這裡。 */
function More({ ids }: { ids: readonly string[] }) {
  const t = useT();
  useCommandTick();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const items = ids.map((id) => command(id)).flatMap((c) => (c ? [commandToMenuItem(c)] : [])).filter((x): x is MenuItem => !!x);
  if (!items.length) return null;
  return (
    <span ref={ref} className="flex shrink-0" data-testid="transport-more">
      <IconButton icon={Ellipsis} label={t("更多")} active={open} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} />
      {open && ref.current && <MenuPanel anchor={{ rect: ref.current.getBoundingClientRect(), side: "bottom" }} items={items} onClose={() => setOpen(false)} />}
    </span>
  );
}

/** 時間軸上面那一列，固定一行：左邊剪輯（選了東西接在後面）、中間播放和時間、右邊響度與縮放。 */
export default function TimelineBars() {
  const ref = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLSpanElement>(null);
  const play = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(Infinity);
  const [room, setRoom] = useState(Infinity);
  const [centred, setCentred] = useState(true);
  useLayoutEffect(() => {
    const [el, s, p] = [ref.current, slot.current, play.current];
    if (!el || !s || !p) return;
    const measure = () => {
      setW(el.clientWidth);
      setRoom(s.clientWidth);
      // 左邊固定的那幾顆佔多寬（不含選取那排）：只跟寬度和按鈕有幾顆有關，選不選東西都一樣
      const fixed = s.parentElement!.clientWidth - s.clientWidth;
      setCentred((el.clientWidth - p.offsetWidth) / 2 - fixed >= SELECTION_MIN);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(s);
    return () => ro.disconnect();
  }, []);
  const show = { slider: w >= TIERS.slider, zoom: w >= TIERS.zoom, toggles: w >= TIERS.toggles, meter: w >= TIERS.meter };
  const more = [...(show.zoom ? [] : MORE.zoom), ...(show.toggles ? [] : MORE.toggles)];
  return (
    <div ref={ref} {...dragHandle("timeline")} className={`grid h-10 shrink-0 items-center gap-x-2 overflow-hidden border-b border-fg/10 bg-panel pl-1 pr-2 ${centred ? "grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)]" : "grid-cols-[minmax(0,1fr)_auto_auto]"}`} data-testid="transport" data-one-row data-centred={centred || undefined}>
      <div className="flex min-w-0 items-center gap-0.5">
        <Grip />
        <EditTools addTrack={show.toggles} />
        {/* 寬度算 0、再撐滿剩下的：選了什麼都不會把中間的播放鍵推走 */}
        <span ref={slot} className="flex w-0 min-w-0 flex-1 overflow-hidden">
          <SelectionBar compact={room < SELECTION_ROOMY} />
        </span>
      </div>
      <div ref={play} className="flex shrink-0 items-center gap-1" data-testid="transport-play">
        <PlayControls total={show.meter} />
      </div>
      <div className="flex min-w-0 items-center justify-end gap-0.5">
        <span className="flex shrink-0 items-center gap-1">
          <MonitorControls meter={show.meter} follow={show.toggles} />
        </span>
        {(show.meter || show.toggles) && <Line />}
        <ViewTools toggles={show.toggles} zoom={show.zoom} slider={show.slider} />
        <More ids={more} />
      </div>
    </div>
  );
}
