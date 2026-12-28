// 最後更新：2026-12-29 04:30（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：按了圖示才跳出來的小框（放滑桿這類不是選單項目的東西）
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface PopoverProps {
  /** 打開它的那顆鈕在畫面上的位置。 */
  anchor: DOMRect;
  /** 無障礙標籤。 */
  label: string;
  onClose: () => void;
  children: ReactNode;
}

const GAP = 4;

/**
 * 掛在某顆鈕下面的小框：點外面、按 Esc、視窗變大小就收起來。
 *
 * 打開它的鈕要標 `aria-haspopup="dialog"` 和 `aria-expanded`：再按一次那顆鈕是它自己收，
 * 這裡先關的話它會馬上又打開。
 */
export default function Popover({ anchor, label, onClose, children }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: anchor.left, top: anchor.bottom + GAP });

  // 先畫再量：對齊鈕的中間，下面放不下就翻到上面，超出視窗往內收
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const below = anchor.bottom + GAP;
    const top = below + r.height > window.innerHeight - GAP ? anchor.top - r.height - GAP : below;
    const left = anchor.left + anchor.width / 2 - r.width / 2;
    setPos({ left: Math.max(GAP, Math.min(left, window.innerWidth - r.width - GAP)), top: Math.max(GAP, top) });
  }, [anchor]);

  useEffect(() => {
    // 聽 pointerdown 不聽 mousedown：時間軸在 pointerdown 就 preventDefault，之後不會再有 mousedown
    const onDown = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node)) return;
      if (e.target instanceof Element && e.target.closest('[aria-haspopup="dialog"][aria-expanded="true"]')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // 只是想收起這個框，不要順便清掉選取
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  return createPortal(
    <div ref={ref} role="dialog" aria-label={label} style={pos} className="fixed z-50 rounded-md border border-fg/10 bg-elevated shadow-e3">
      {children}
    </div>,
    document.body,
  );
}
