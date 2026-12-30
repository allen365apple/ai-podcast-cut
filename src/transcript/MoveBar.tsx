// 最後更新：2026-12-31 05:10（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：按了「搬到…」之後，逐字稿上面那一條「點一句，放到它前面」
import { useT } from "../i18n";
import { useTimeline } from "../store/timeline";
import { moveSelected } from "../timeline/moveTo";
import { Button } from "../ui/index";

/** 正在挑要搬到哪裡。點逐字稿的一句就放到它前面；Esc 或取消就不搬。 */
export default function MoveBar() {
  const t = useT();
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1 border-b border-accent/40 bg-accent/10 px-3 py-1.5" data-testid="move-bar">
      <span className="mr-auto text-[13px] text-fg">{t("點一句，放到它前面")}</span>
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
  );
}
