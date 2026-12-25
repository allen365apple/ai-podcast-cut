// 最後更新：2026-12-25 22:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增瀏覽器版的連線提示
import { useEffect } from "react";
import { MonitorOff, PlugZap } from "lucide-react";
import { useT } from "../i18n";
import { useUi as useToasts } from "../ui";
import { Button, Modal } from "../ui/index";
import { useWebLink } from "./env";

const UPDATE_TOAST_MS = 10 * 60 * 1000;

/** 後端沒開、另一個分頁接手、介面有新版 —— 這三件事只有瀏覽器版會發生。 */
export default function WebStatus() {
  const t = useT();
  const { state, updated } = useWebLink();

  useEffect(() => {
    if (!updated) return;
    useWebLink.setState({ updated: false });
    useToasts.getState().pushToast("info", t("介面更新了"), { action: { label: t("重新整理"), onClick: () => location.reload() }, ttlMs: UPDATE_TOAST_MS });
  }, [updated, t]);

  if (state === "replaced")
    return (
      <Modal
        onClose={() => {}}
        dismissOnBackdrop={false}
        size="sm"
        zClass="z-[120]"
        icon={MonitorOff}
        title={t("已經在另一個分頁打開")}
        footer={
          <Button variant="primary" onClick={() => location.reload()}>
            {t("改在這一頁剪")}
          </Button>
        }
      >
        <p className="text-sm text-fg/70">{t("同一時間只能在一個分頁剪輯，免得兩邊互相蓋掉。這一頁可以直接關掉。")}</p>
      </Modal>
    );
  if (state === "offline")
    return (
      <Modal onClose={() => {}} dismissOnBackdrop={false} size="sm" zClass="z-[120]" icon={PlugZap} title={t("剪輯程式沒有在執行")}>
        <p className="text-sm text-fg/70">{t("重新打開「AI Podcast Cut 網頁版」，這一頁就會自動接回來。請先不要關掉這個分頁。")}</p>
      </Modal>
    );
  return null;
}
