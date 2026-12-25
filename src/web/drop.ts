// 最後更新：2026-12-25 22:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增瀏覽器版的拖放開檔
import { invoke } from "@tauri-apps/api/core";
import { errMessage } from "../api";
import { isAudioPath } from "../commands/appActions";
import { t } from "../i18n";
import { useUi } from "../store/ui";
import { toast } from "../ui";

/**
 * 瀏覽器的拖放只給檔名、大小與內容，不給路徑。內容不上傳，改請後端用這些資訊
 * 在本機找到同一個檔案；找不到就請使用者用「開啟」選。
 */
export function installWebDrop(open: (path: string) => void): () => void {
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  const over = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); // 沒擋的話瀏覽器會離開這一頁去開那個檔案
    if (!useUi.getState().dragOver) useUi.getState().setDragOver(true);
  };
  const leave = (e: DragEvent) => {
    if (!e.relatedTarget) useUi.getState().setDragOver(false);
  };
  const drop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    useUi.getState().setDragOver(false);
    for (const f of Array.from(e.dataTransfer?.files ?? [])) {
      if (!isAudioPath(f.name) && !f.name.endsWith(".aicut.json")) continue;
      invoke<string | null>("web_locate", { name: f.name, size: f.size, mtime: f.lastModified })
        .then((p) => (p ? open(p) : toast.error(t("找不到「{name}」在電腦裡的位置，請改用「開啟音檔」選它", { name: f.name }))))
        .catch((err) => toast.error(errMessage(err)));
    }
  };
  window.addEventListener("dragover", over);
  window.addEventListener("dragleave", leave);
  window.addEventListener("drop", drop);
  return () => {
    window.removeEventListener("dragover", over);
    window.removeEventListener("dragleave", leave);
    window.removeEventListener("drop", drop);
  };
}
