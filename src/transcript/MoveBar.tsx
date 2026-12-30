// 最後更新：2026-12-31 06:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：寫出正在搬哪一句；蓋在標題那一列上面，下面的字不會往下跑
import { useT } from "../i18n";
import { useTimeline } from "../store/timeline";
import { moveSelected, movingText } from "../timeline/moveTo";
import { Button } from "../ui/index";

/** 正在挑要搬到哪裡。點逐字稿的一句就放到它前面；Esc 或取消就不搬。蓋住標題那一列，逐字稿不動，才不會點錯句。 */
export default function MoveBar() {
  const t = useT();
  const text = movingText();
  return (
    <div className="absolute inset-0 z-20 bg-panel" data-testid="move-bar">
    <div className="flex h-full items-center gap-x-1 border-b border-accent/40 bg-accent/10 px-3">
      <span className="mr-auto flex min-w-0 flex-col text-[12px] leading-[15px]">
        {text && (
          <span className="truncate text-fg/70" title={text}>
            {t("搬{s}", { s: text })}
          </span>
        )}
        <span className="truncate font-medium text-fg">{t("點一句，放到它前面")}</span>
      </span>
      <Button variant="ghost" onClick={() => void moveSelected("start")}>
        {t("最前面")}
      </Button>
      <Button variant="ghost" onClick={() => void moveSelected("end")}>
        {t("最後面")}
      </Button>
      <Button variant="ghost" title="Esc" onClick={() => useTimeline.getState().setMoving(false)}>
        {t("取消")}
      </Button>
    </div>
    </div>
  );
}
