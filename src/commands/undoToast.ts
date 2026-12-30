// 最後更新：2026-12-31 03:00（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：拿掉用不到的「順便放回」：那些東西現在跟著同一筆復原
import { t } from "../i18n";
import { useEdits } from "../store/edits";
import { toast } from "../ui";

/**
 * 做一件會改剪輯的事，然後 toast 一句話 + 一顆「復原」。
 *
 * 復原時要確認歷史頂端還是自己這一筆 —— 之後又做了別的事，按下去只會退最後一步，
 * 那不是使用者以為的那一筆，所以改成提示他用「復原」一步一步退。
 */
export async function withUndoToast(text: string, apply: () => void | Promise<void>): Promise<void> {
  const top = () => {
    const { past } = useEdits.getState();
    return past[past.length - 1];
  };
  const before = top();
  await apply();
  const mine = top();
  if (!mine || mine === before) return; // 什麼都沒做，不要給一顆會退到別的動作的復原鈕
  toast.undo(text, () => {
    if (top() === mine) useEdits.getState().undo();
    else toast.info(t("後面還有別的修改，請用「復原」一步一步退回"));
  });
}
