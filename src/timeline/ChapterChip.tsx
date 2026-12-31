// 最後更新：2026-12-31 08:04（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：拖章節時跟著滑鼠走的小牌子：哪一章、放開會到哪裡
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { colorOf } from "../tracks/colors";
import type { Point } from "./hold";

const W = 220;

/** 自己跟著滑鼠動，清單和時間軸不用每動一下就重畫。 */
export default function ChapterChip({ at, color, title, to }: { at: Point; color?: number; title: string; to: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const put = (p: Point) => {
      const el = ref.current;
      if (!el) return;
      el.style.left = `${Math.max(4, Math.min(window.innerWidth - W - 4, p.clientX + 14))}px`;
      el.style.top = `${Math.max(4, Math.min(window.innerHeight - 52, p.clientY + 14))}px`;
    };
    put(at);
    window.addEventListener("pointermove", put);
    return () => window.removeEventListener("pointermove", put);
    // 只在出現的那一刻放到滑鼠旁邊，之後自己跟
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return createPortal(
    <div ref={ref} aria-hidden data-testid="chapter-chip" className="glass pointer-events-none fixed z-[130] w-max rounded-md border border-fg/15 px-2 py-1.5 text-xs leading-4 text-fg shadow-e3" style={{ maxWidth: W }}>
      <span className="flex items-center gap-1.5">
        {color !== undefined && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(color) }} />}
        <span className="truncate font-medium">{title}</span>
      </span>
      {to && <span className="block truncate text-fg/65">{to}</span>}
    </div>,
    document.body,
  );
}
