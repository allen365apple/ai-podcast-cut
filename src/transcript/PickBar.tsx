// 最後更新：2026-12-31 05:10（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：加「搬到…」：選好的字或章節可以搬到別句前面
// 放在選取的最後一個字旁邊沒有字的地方（place.ts），跟著逐字稿一起捲。還在拖的時候不出現。
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject, type SyntheticEvent } from "react";
import { ArchiveRestore, Bot, Copy, MoveVertical, Scissors } from "lucide-react";
import { runCommand } from "../commands/registry";
import { formatShortcut } from "../commands/shortcut";
import { useT } from "../i18n";
import { Button, IconButton } from "../ui/index";
import { placeBar, type Box } from "./place";

/** 字的上下各有 4px 的反白邊，那裡沒有筆畫，可以靠近一點。 */
const PAD = 4;
const keepFocus = (e: MouseEvent) => e.preventDefault();
const hold = (e: SyntheticEvent) => e.stopPropagation();

/** stamp 變了就重算位置（選取、畫出來的段落、字級）。gone：選的整段都已經剪掉了，刪除換成放回來。 */
export default function PickBar({ box, stamp, lineH, gone, dragging, onAsk }: { box: RefObject<HTMLElement>; stamp: string; lineH: number; gone: boolean; dragging: () => boolean; onAsk: () => void }) {
  const t = useT();
  const me = useRef<HTMLDivElement>(null);
  // 一開始拖就有選取、這顆就掛上來了，那時候已經按著
  const [held, setHeld] = useState(dragging);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!me.current?.contains(e.target as Node)) setHeld(true);
    };
    const up = () => setHeld(false);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);
  useEffect(() => {
    if (!box.current) return;
    const seen = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    seen.observe(box.current);
    return () => seen.disconnect();
  }, [box]);

  useLayoutEffect(() => {
    const el = box.current;
    const lit = el?.querySelectorAll(".word-chip--sel");
    const bar = me.current;
    if (held || !el || !bar || !lit?.length) return setAt(null);
    const b = el.getBoundingClientRect();
    const boxes = (e: Element): Box[] => [...e.getClientRects()].map((r) => ({ left: r.left, right: r.right, top: r.top + PAD, bottom: r.bottom - PAD }));
    const first = boxes(lit[0])[0];
    const last = boxes(lit[lit.length - 1]).slice(-1)[0];
    if (!first || !last) return setAt(null);
    const taken = [...el.querySelectorAll(".word-chip, [data-pid] button, [data-cutbar]")].flatMap(boxes);
    const view = { left: b.left + 8, top: b.top + 4, right: b.left + el.clientWidth - 12, bottom: b.bottom - 4 };
    const to = placeBar({ first, last, taken, view, lineH, w: bar.offsetWidth, h: bar.offsetHeight });
    setAt({ left: to.left - b.left, top: to.top - b.top + el.scrollTop });
  }, [box, stamp, lineH, gone, held, width]);

  return (
    <div ref={me} onPointerDown={hold} onDoubleClick={hold} className={`absolute z-20 flex w-max items-center gap-0.5 rounded-md border border-fg/10 bg-elevated p-0.5 shadow-e2 ${at ? "" : "invisible"}`} style={at ?? { left: 0, top: 0 }} data-testid="pick-bar">
      <IconButton
        icon={gone ? ArchiveRestore : Scissors}
        iconSize={14}
        box="h-6 w-7"
        label={`${gone ? t("放回來") : t("剪掉")}（${formatShortcut(gone ? "R" : "Delete")}）`}
        onMouseDown={keepFocus}
        onClick={() => void runCommand(gone ? "edit.restore" : "edit.cut")}
        className={gone ? "" : "!text-accent"}
        data-testid="pick-cut"
      />
      <IconButton icon={Copy} iconSize={14} box="h-6 w-7" label={`${t("複製")}（${formatShortcut("Ctrl+C")}）`} onMouseDown={keepFocus} onClick={() => void runCommand("edit.copy")} data-testid="pick-copy" />
      {!gone && (
        <Button variant="ghost" icon={MoveVertical} className="!h-6 !px-2" title={t("把選的這段搬到別的地方：按了之後，點要放在哪一句前面")} onMouseDown={keepFocus} onClick={() => void runCommand("edit.moveTo")} data-testid="pick-move">
          {t("搬到…")}
        </Button>
      )}
      <Button variant="ghost" icon={Bot} className="!h-6 !px-2" title={t("把選的這段交給 AI 助手，接著打字問它")} onMouseDown={keepFocus} onClick={onAsk} data-testid="ask-ai">
        {t("問 AI")}
      </Button>
    </div>
  );
}
