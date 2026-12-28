// 最後更新：2026-12-28 18:40（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：降噪、壓縮器、EQ、響度的標題加上說明
import { useEffect, type PointerEvent, type ReactNode } from "react";
import { GripVertical, RotateCcw, WandSparkles, X } from "lucide-react";
import EffectPanel from "../../effects/panel/EffectPanel";
import { useT } from "../../i18n";
import Splitter from "../../shell/Splitter";
import { useResizable } from "../../shell/useResizable";
import { useEdits } from "../../store/edits";
import { useProject } from "../../store/project";
import { useSound } from "../../store/sound";
import { useSoundPanel, type Dock } from "../../store/soundPanel";
import { Button, IconButton, Icon, Segmented } from "../../ui/index";
import { LIMITS, START, type SoundSpec } from "../spec";
import { autoSound, clearSound, regrab, tune, tuneComp, tuneDenoise } from "../tune";
import CompGraph from "./CompGraph";
import { Module, Row } from "./controls";
import EqGraph from "./EqGraph";
import Loudness, { Leveling } from "./Loudness";

/** 工具列的高度；浮動時不能蓋住它。 */
const TOP = 44;
/** 拖到離邊上這麼近就停過去。 */
const EDGE = 28;

/** 抓著標題拖：離開原位就浮起來，靠到左右兩邊放開就停在那裡。 */
function drag(e: PointerEvent<HTMLElement>): void {
  if (e.button !== 0 || (e.target as Element).closest("button")) return;
  e.preventDefault();
  const box = e.currentTarget.closest("aside")!.getBoundingClientRect();
  const [dx, dy] = [e.clientX - box.left, e.clientY - box.top];
  const from = { x: e.clientX, y: e.clientY };
  const { place, keep } = useSoundPanel.getState();
  let moved = false;
  const move = (ev: globalThis.PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
    moved = true;
    const drop = ev.clientX < EDGE ? "left" : ev.clientX > window.innerWidth - EDGE ? "right" : null;
    place({
      dock: "float",
      x: Math.round(Math.max(0, Math.min(window.innerWidth - box.width, ev.clientX - dx))),
      y: Math.round(Math.max(TOP, Math.min(window.innerHeight - 120, ev.clientY - dy))),
      drop,
    });
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    document.body.style.userSelect = "";
    const { drop } = useSoundPanel.getState();
    if (drop) place({ dock: drop, drop: null });
    keep();
  };
  document.body.style.userSelect = "none";
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/** 面板的寬度，停在哪一邊都一樣寬。 */
export const useSoundWidth = () => useResizable({ storageKey: "aicut:soundW", initial: 320, min: 288, max: 460, axis: "x", invert: useSoundPanel((s) => s.dock) !== "left" });

/** 右邊的面板：「聲音」或「效果」其中一頁。放在畫面最右邊，也可以拖成浮動的、或停到左邊。 */
export default function SoundPanel({ at, size }: { at: Dock; size: ReturnType<typeof useResizable> }) {
  const t = useT();
  const open = useSoundPanel((s) => s.open && s.dock === at);
  const { x, y, drop, tab } = useSoundPanel();
  const mediaId = useProject((s) => s.activeMediaId);
  const room = at === "right" && open && mediaId ? size.size : 0;
  useEffect(() => {
    if (!room) return;
    document.documentElement.style.setProperty("--dock-right", `${room}px`);
    return () => void document.documentElement.style.removeProperty("--dock-right");
  }, [room]);
  if (!open || !mediaId) return null;

  const float = at === "float";
  const panel = (
    <aside
      data-testid={tab === "effect" ? "effects" : "sound"}
      aria-label={tab === "effect" ? t("效果") : t("聲音")}
      className={`flex min-h-0 shrink-0 flex-col bg-panel ${float ? "fixed z-30 overflow-hidden rounded-md border border-fg/15 shadow-2xl" : at === "right" ? "border-l border-fg/10" : "border-r border-fg/10"}`}
      style={{ width: size.size, ...(float ? { left: `clamp(0px, ${x}px, calc(100vw - ${size.size}px))`, top: `clamp(${TOP}px, ${y}px, calc(100vh - 120px))`, maxHeight: `calc(100vh - ${Math.max(TOP, y) + 8}px)` } : {}) }}
    >
      {tab === "effect" ? (
        <>
          <PanelHeader title={t("效果")} />
          <EffectPanel mediaId={mediaId} />
        </>
      ) : (
        <Panel mediaId={mediaId} />
      )}
    </aside>
  );
  return (
    <>
      {at === "right" && <Splitter axis="x" onPointerDown={size.onPointerDown} />}
      {panel}
      {at === "left" && <Splitter axis="x" onPointerDown={size.onPointerDown} />}
      {float && drop && <div aria-hidden className={`pointer-events-none fixed bottom-0 z-20 border-accent bg-accent/15 ${drop === "left" ? "left-0 border-r-2" : "right-0 border-l-2"}`} style={{ top: TOP, width: size.size }} />}
    </>
  );
}

/** 面板最上面那一列：抓著拖、點兩下浮起來或停回去；children 是關閉鈕前面的按鈕。 */
function PanelHeader({ title, children }: { title: string; children?: ReactNode }) {
  const t = useT();
  return (
    <header
      onPointerDown={drag}
      onDoubleClick={(e) => {
        if ((e.target as Element).closest("button")) return;
        const s = useSoundPanel.getState();
        s.place({ dock: s.dock === "float" ? "right" : "float" });
        s.keep();
      }}
      className="flex h-9 shrink-0 cursor-grab select-none items-center gap-1 pl-1.5 pr-1.5 active:cursor-grabbing"
    >
      <span className="flex flex-1 items-center gap-1" title={t("拖曳可以移動\n拖到左右兩邊就停在那裡")}>
        <Icon icon={GripVertical} size={14} className="text-fg/35" />
        <span className="text-[13px] font-medium text-fg/80">{title}</span>
      </span>
      {children}
      <IconButton icon={X} label={t("關閉")} iconSize={15} onClick={() => useSoundPanel.getState().toggle()} />
    </header>
  );
}

function Panel({ mediaId }: { mediaId: string }) {
  const t = useT();
  const saved = useEdits((s) => s.sounds[mediaId] ?? null);
  const { dry, broken, listening } = useSound();
  const spec: SoundSpec = saved ?? START;
  const { denoise, comp, eq } = spec;
  const toggle = (key: "denoise" | "comp" | "eq", label: string) => (on: boolean) => {
    regrab();
    tune(label, (s) => ({ ...s, [key]: { ...s[key], on } }));
  };

  return (
    <>
      <PanelHeader title={t("聲音")}>
        <IconButton icon={RotateCcw} label={t("全部關掉，增益回到自動")} iconSize={14} disabled={!saved} onClick={clearSound} />
      </PanelHeader>
      <div className="flex shrink-0 items-center gap-2 px-3 pb-2.5">
        <Button variant={saved ? "secondary" : "primary"} icon={WandSparkles} loading={listening} onClick={() => void autoSound()} title={t("聽一遍整集，自動設好降噪、壓縮器、EQ 和響度")} className="flex-1" data-testid="sound-auto">
          {t("自動調整")}
        </Button>
        {saved && (
          <Segmented
            size="sm"
            ariaLabel={t("比較")}
            value={dry ? "dry" : "wet"}
            onChange={(v) => useSound.setState({ dry: v === "dry" })}
            options={[
              { value: "dry", label: t("處理前") },
              { value: "wet", label: t("處理後") },
            ]}
          />
        )}
      </div>
      {broken && (
        <p className="px-3 pb-2 text-xs text-danger" title={broken}>
          {t("聲音處理載不進來，請重新整理頁面")}
        </p>
      )}
      <div className={`min-h-0 overflow-y-auto transition-opacity ${dry ? "opacity-50" : ""}`}>
        <Module id="denoise" title={t("降噪")} tip={t("把冷氣、電扇這類一直都在的底噪壓低，人聲比較乾淨")} on={denoise.on} onToggle={toggle("denoise", "降噪")}>
          <Row label={t("雜音")} tip={t("冷氣、電扇、底噪壓低多少")} value={denoise.db} range={LIMITS.denoise} unit="dB" home={START.denoise.db} onChange={(db) => tuneDenoise("雜音", { db })} />
          <Row label={t("低頻")} tip={t("這個頻率以下的隆隆聲切掉\n0 是不切")} value={denoise.rumbleHz} range={LIMITS.rumble} unit="Hz" home={START.denoise.rumbleHz} onChange={(rumbleHz) => tuneDenoise("低頻", { rumbleHz })} />
          <Row label={t("齒音")} tip={t("刺耳的「嘶」「此」壓低多少")} value={Math.round(denoise.deess * 100)} range={[0, 100, 5]} unit="%" home={30} onChange={(v) => tuneDenoise("齒音", { deess: v / 100 })} />
        </Module>
        <Module id="comp" title={t("壓縮器")} tip={t("把太大聲的地方壓小，整集聽起來一樣大聲\n壓完變小聲的，用下面的「補償」補回來；最後有「限制器」擋住破音")} on={comp.on} onToggle={toggle("comp", "壓縮器")}>
          <div className="flex gap-3">
            <CompGraph comp={comp} />
            <div className="min-w-0 flex-1">
              <Row tight label={t("臨界值")} tip={t("超過這個音量才開始壓\n抓比平穩的段落低 2 dB")} value={comp.threshold} range={LIMITS.threshold} digits={1} unit="dB" home={START.comp.threshold} onChange={(threshold) => tuneComp("臨界值", { threshold })} />
              <Row tight label={t("比率")} tip={t("忽大忽小用 4，平穩用 2")} value={comp.ratio} range={LIMITS.ratio} digits={1} unit=": 1" home={START.comp.ratio} onChange={(ratio) => tuneComp("比率", { ratio })} />
              <Row tight label={t("啟動")} tip={t("變大聲之後多久壓下來\n8 到 20 毫秒")} value={comp.attackMs} range={LIMITS.attack} unit="ms" home={START.comp.attackMs} onChange={(attackMs) => tuneComp("啟動", { attackMs })} />
              <Row tight label={t("釋放")} tip={t("變小聲之後多久放開\n300 到 1000 毫秒")} value={comp.releaseMs} range={LIMITS.release} unit="ms" home={START.comp.releaseMs} onChange={(releaseMs) => tuneComp("釋放", { releaseMs })} />
            </div>
          </div>
        </Module>
        <Module id="eq" title="EQ" tip={t("調音色：低音太悶就拉低，想更清楚就把高音拉高一點")} on={eq.on} onToggle={toggle("eq", "EQ")}>
          <EqGraph spec={spec} />
        </Module>
      </div>
      {/* 輸出前一定要看的就是這塊：視窗矮的時候捲上面的，它留在原地 */}
      <div className={`shrink-0 pb-1.5 transition-opacity ${dry ? "opacity-50" : ""}`}>
        <Module id="loudness" title={t("響度")} tip={t("整集聽起來多大聲。各平台有建議值，選好目標，補償會自動補到那裡")} on side={<Leveling />}>
          <Loudness mediaId={mediaId} />
        </Module>
      </div>
    </>
  );
}
