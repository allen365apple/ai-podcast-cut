// 最後更新：2026-12-29 18:15（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：逐字稿選字之後的「問 AI」小按鈕
// 放在選取的最後一個字下面（靠近放開滑鼠的地方），跟著逐字稿一起捲。還在拖的時候不出現。
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Bot } from "lucide-react";
import { useT } from "../i18n";
import { Button } from "../ui/index";

const GAP = 4;

/** stamp 變了就重算位置（選取、畫出來的段落、字級）。 */
export default function AskAi({ box, stamp, dragging, onAsk }: { box: RefObject<HTMLElement>; stamp: string; dragging: () => boolean; onAsk: () => void }) {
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
    const rects = lit?.[lit.length - 1]?.getClientRects();
    const last = rects?.[rects.length - 1];
    if (held || !el || !last) return setAt(null);
    const b = el.getBoundingClientRect();
    const [w, h] = [me.current?.offsetWidth ?? 0, me.current?.offsetHeight ?? 0];
    // 最後一行貼著底：放到那一行上面，不然看不到
    const under = last.bottom + GAP + h <= b.bottom || last.bottom > b.bottom;
    setAt({ left: Math.max(8, Math.min(last.right - b.left - w, el.clientWidth - w - 16)), top: (under ? last.bottom + GAP : last.top - GAP - h) - b.top + el.scrollTop });
  }, [box, stamp, held, width]);

  return (
    <div ref={me} className={`absolute z-20 rounded bg-elevated shadow-e2 ${at ? "" : "invisible"}`} style={at ?? { left: 0, top: 0 }}>
      <Button icon={Bot} title={t("把選的這段放進 AI 對話，接著打字問它")} onMouseDown={(e) => e.preventDefault()} onClick={onAsk} data-testid="ask-ai">
        {t("問 AI")}
      </Button>
    </div>
  );
}
