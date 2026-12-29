// 最後更新：2026-12-25 22:59（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：長說明收進一顆小圖示，滑過去才看得到
import { createContext, useContext } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";
import Icon from "./Icon";

/** 對話框標題列旁邊的位置；沒有對話框時是 null。 */
export const HintSlot = createContext<HTMLElement | null>(null);

/** `inTitle`：整個對話框的說明，圖示放到標題旁邊，不佔內容的一行。 */
export default function Hint({ text, inTitle = false }: { text: string; inTitle?: boolean }) {
  const slot = useContext(HintSlot);
  const plain = text.replace(/\*\*/g, "");
  const dot = (
    <span data-hint title={plain} tabIndex={0} aria-label={plain} className="inline-grid h-5 w-5 shrink-0 cursor-help place-items-center rounded text-fg/40 hover:text-fg/80 focus-visible:outline-2 focus-visible:outline-accent/60">
      <Icon icon={Info} size={14} />
    </span>
  );
  return inTitle && slot ? createPortal(dot, slot) : dot;
}
