// 最後更新：2026-12-28 11:48（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：點開剪掉的記號，段落下面的小列：聽接起來的樣子、放回來
import { ArchiveRestore, Play, Scissors, Square } from "lucide-react";
import { t } from "../i18n";
import { Icon, IconButton } from "../ui/index";
import type { CutRun } from "./paragraphs";

export interface CutBarInfo {
  run: CutRun;
  /** 接起來之後，前面最後幾個字、後面最前幾個字。 */
  before: string;
  after: string;
}

/** 按了不搶焦點：接著按空白鍵還是播放，不是再按一次這顆。 */
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

/**
 * 放在段落下面、不放在字中間：剪的範圍一變，字會跟著移，按鈕要留在手邊。
 * 前後文的寬度固定，也是同一個原因。
 */
export default function CutBar({ bar, hearing, onHear, onRestore }: { bar: CutBarInfo; hearing: boolean; onHear: (r: CutRun) => void; onRestore: (r: CutRun) => void }) {
  const { run, before, after } = bar;
  return (
    <div data-cutbar={run.from} className="my-1 flex w-fit max-w-full cursor-default items-center gap-1 rounded-md bg-fg/[0.07] px-1 py-0.5 text-[13px] text-fg/75">
      <IconButton icon={hearing ? Square : Play} label={hearing ? t("停止") : t("聽接起來的樣子")} active={hearing} onMouseDown={keepFocus} onClick={() => onHear(run)} data-hear={run.from} />
      <span className="w-[8em] truncate text-right">{before}</span>
      <Icon icon={Scissors} size={13} className="mx-1 shrink-0 text-danger" />
      <span className="w-[8em] truncate">{after}</span>
      <IconButton icon={ArchiveRestore} label={t("放回來")} onMouseDown={keepFocus} onClick={() => onRestore(run)} data-restore={run.from} />
    </div>
  );
}
