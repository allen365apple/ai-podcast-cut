// 最後更新：2026-12-30 13:56（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：從 Finder 拖到空的時間軸，放在哪一格就是什麼
import { invoke } from "@tauri-apps/api/core";
import { errMessage } from "../api";
import { isAudioPath } from "../commands/appActions";
import { t } from "../i18n";
import { useUi } from "../store/ui";
import type { Zone } from "../tracks/zones";
import { toast } from "../ui";

/** 放在空的時間軸的哪一格（EmptyTimeline）；其他地方是 null。 */
export const zoneUnder = (el: EventTarget | null): Zone | null => ((el instanceof Element ? el.closest<HTMLElement>("[data-zone]")?.dataset.zone : undefined) as Zone | undefined) ?? null;

/**
 * 瀏覽器的拖放只給檔名、大小與內容，不給路徑。內容不上傳，改請後端用這些資訊
 * 在本機找到同一個檔案；找不到就請使用者用「開啟」選。
 */
export function installWebDrop(open: (paths: string[], zone: Zone | null) => void): () => void {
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
    const zone = zoneUnder(e.target);
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => isAudioPath(f.name) || f.name.endsWith(".aicut.json"));
    // 一起拖進來的當成一批：幾個多聲道錄音檔要接成一份，不是各開各的
    void Promise.all(
      files.map((f) =>
        invoke<string | null>("web_locate", { name: f.name, size: f.size, mtime: f.lastModified })
          .then((p) => p ?? (toast.error(t("找不到「{name}」在電腦裡的位置，請改用「開啟音檔」選它", { name: f.name })), null))
          .catch((err) => (toast.error(errMessage(err)), null)),
      ),
    ).then((list) => {
      const paths = list.filter((p): p is string => !!p);
      if (paths.length) open(paths, zone);
    });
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
