// 最後更新：2026-12-29 20:42（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：「請對方先存好」改從 handoff.ts 拿
import { useEffect, useState } from "react";
import { Download, MonitorOff, PlugZap, RefreshCw, Send } from "lucide-react";
import { flushProject } from "../commands/appActions";
import { needsIdle } from "../commands/guards";
import { useT } from "../i18n";
import { useJobs } from "../store/jobs";
import { toast } from "../ui";
import { Button, Modal } from "../ui/index";
import { useWebLink } from "./env";
import { isPublishPage } from "./publish";
import { askSaved } from "./handoff";
import { applyUpdate } from "./update";
import { reloadForUpdate } from "./window";

/** 後端沒開、另一個分頁接手、介面有新版 —— 這三件事只有瀏覽器版會發生。 */
export default function WebStatus() {
  const t = useT();
  const { state, updated, newer, taker, updating } = useWebLink();
  const [asking, setAsking] = useState(false);
  const publish = isPublishPage();
  /** 剪輯台接回去了：上架台這一頁的事做完了。 */
  const handedBack = publish && state === "replaced" && taker === "editor";

  const [reloading, setReloading] = useState(false);
  const update = async () => {
    if (newer) return applyUpdate(flushProject);
    // 輸出、辨識跑到一半重新整理，結果就沒有地方收了
    if (!needsIdle().ok) return void toast.error(t("還有工作在跑，做完再更新"));
    setReloading(true);
    if (await reloadForUpdate(flushProject).catch(() => false)) return;
    setReloading(false);
    toast.error(t("還沒存好，請再按一次"));
  };

  // 從剪輯台開出來的那一頁可以自己關；瀏覽器不准關的話，留在下面的說明
  useEffect(() => {
    if (!handedBack) return;
    // 工作做到一半被接手的話先不關：留著讓人看到那一次沒做完
    const lost = useJobs.getState().jobs.some((j) => j.status === "error" || j.status === "running" || j.status === "queued");
    if (!lost) window.close();
  }, [handedBack]);

  /** 改由這一頁接手。正在用的那一頁先存好，這一頁才從檔案接著做。 */
  const take = async () => {
    setAsking(true);
    const a = await askSaved();
    if (a === "busy" || a === "timeout") {
      setAsking(false);
      toast.error(a === "busy" ? t("另一頁還有工作在跑（例如 AI 正在寫）。做完再切過來。") : t("另一頁還沒存好，請再按一次"));
      return;
    }
    location.reload();
  };

  if (state === "replaced") {
    const paused = !publish && taker === "publish";
    return (
      <Modal
        onClose={() => {}}
        dismissOnBackdrop={false}
        size="sm"
        zClass="z-[120]"
        icon={paused ? Send : MonitorOff}
        title={paused ? t("上架台開著，剪輯先停在這裡") : handedBack ? t("已經回到剪輯台") : t("已經在另一個分頁打開")}
        footer={
          <Button variant="primary" loading={asking} disabled={asking} onClick={() => void take()} data-testid="web-take">
            {publish ? t("再開上架台") : paused ? t("回來剪輯") : t("改在這一頁剪")}
          </Button>
        }
      >
        <p className="text-sm text-fg/70" data-testid="web-replaced">
          {paused
            ? t("同一集同時只能在一頁動，免得兩邊互相蓋掉。上架台改的東西都存在同一份專案裡，回來不會不見。")
            : publish
              ? t("這一頁可以直接關掉。")
              : t("同一時間只能在一個分頁剪輯，免得兩邊互相蓋掉。這一頁可以直接關掉。")}
        </p>
      </Modal>
    );
  }
  // 換版時主程式會關掉一下，那不是「沒有在執行」
  if (updating)
    return (
      <Modal onClose={() => {}} dismissOnBackdrop={false} size="sm" zClass="z-[120]" icon={Download} title={t("正在換上新版")}>
        <p className="text-sm text-fg/70" data-testid="web-updating">
          {t("大約一分鐘。換好之後這一頁會自己接回來，請先不要關掉。")}
        </p>
      </Modal>
    );
  if (state === "offline")
    return (
      <Modal onClose={() => {}} dismissOnBackdrop={false} size="sm" zClass="z-[120]" icon={PlugZap} title={t("剪輯程式沒有在執行")}>
        <p className="text-sm text-fg/70">{t("重新打開剪輯台的程式，這一頁就會自動接回來。請先不要關掉這個分頁。")}</p>
      </Modal>
    );
  if (updated || newer)
    return (
      // 在頂列正中間的空位，不蓋到逐字稿；對話框開著時在它後面
      <div className="toast-in fixed left-1/2 top-1.5 z-[90] -translate-x-1/2" role="status">
        <Button variant="primary" size="md" icon={RefreshCw} loading={reloading} className="rounded-full shadow-e3" title={t("會先存好，更新完回到現在剪的地方")} onClick={() => void update()} data-testid="web-update">
          {t("有新版本，點此更新")}
        </Button>
      </div>
    );
  return null;
}
