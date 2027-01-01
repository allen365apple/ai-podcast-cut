// 最後更新：2027-01-02 04:51（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：練習場的片段不輸出
import { t } from "../i18n";
import { practicing } from "../guide/flag";
import { openDialog } from "../store/dialogs";
import { useProject } from "../store/project";
import { useSolo } from "../store/solo";
import { markedRange } from "../store/timeline";
import { derivedOf } from "../tracks/current";
import { toast } from "../ui";

/** 標了入點、出點就只輸出那一段（視窗裡可以改回整集），沒標就是整集。 */
export function openRender(): void {
  if (practicing()) return void toast.info(t("這是練習用的，先離開練習場"));
  // 獨聽只是用來聽的；輸出看的是靜音。開著獨聽按輸出的人多半以為會照現在聽到的出
  const id = useProject.getState().activeMediaId;
  if (id && useSolo.getState().ids[id]?.length) toast.info(t("獨聽（S）不影響輸出：輸出照的是靜音（M）的設定"));
  openDialog("render", { range: id ? markedRange(derivedOf(id).outMs) : null });
}
