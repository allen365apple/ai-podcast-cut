// 最後更新：2026-12-29 19:11（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：列出這一集的舊版本，挑一份回去
// 剪的時候每 10 分鐘留一份（後端 versions.rs）。回去之前現在的樣子也會留，所以不用再問一次確定嗎。
import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { api, errMessage, type ProjectVersion } from "../api";
import { restoreVersion } from "../commands/appActions";
import { useLang, useT } from "../i18n";
import { useProject } from "../store/project";
import { formatDuration } from "../time";
import { useDerived } from "../tracks/current";
import { toast } from "../ui";
import { Button, Modal } from "../ui/index";

export default function VersionsDialog({ mediaId, onClose }: { mediaId: string; onClose: () => void }) {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const key = useProject((s) => s.media[0]?.id);
  const now = useDerived(mediaId).outMs;
  const [list, setList] = useState<ProjectVersion[] | null>(null);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!key) return;
    api.projectVersions(key).then(setList, (e) => {
      const m = errMessage(e);
      setWhy(/not found|project_versions/i.test(m) ? t("這個功能要先換上新版的程式") : m);
    });
  }, [key, t]);

  const at = (ms: number) => new Date(ms).toLocaleString(lang, { month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  const back = async (v: ProjectVersion) => {
    setBusy(true);
    const ok = await restoreVersion(v.name);
    setBusy(false);
    if (!ok) return;
    onClose();
    toast.success(t("已回到 {time} 的樣子，剛才的也留了一份", { time: at(v.at) }));
  };

  return (
    <Modal title={t("回到舊版本")} icon={History} size="sm" onClose={onClose} bodyClassName="max-h-[60vh] overflow-y-auto">
      <p className="border-b border-fg/10 px-5 py-2.5 text-xs leading-relaxed text-fg/60">{t("剪的時候每 10 分鐘留一份。現在的成品長 {len}。", { len: formatDuration(now) })}</p>
      {why || !list?.length ? (
        <p className="px-5 py-8 text-center text-[13px] text-fg/55" data-testid="versions-empty">{why || (list ? t("還沒有舊版本，剪一陣子就會有") : t("載入中…"))}</p>
      ) : (
        <ul className="divide-y divide-fg/8" data-testid="versions">
          {list.map((v) => (
            <li key={v.name} className="flex items-center gap-3 px-5 py-2 text-[13px] tabular-nums">
              <span className="min-w-0 flex-1 text-fg/90">{at(v.at)}</span>
              <span className="text-xs text-fg/55" title={t("成品長度")}>
                {v.out_ms > 0 ? formatDuration(v.out_ms) : t("還沒剪")}
              </span>
              <Button disabled={busy} onClick={() => void back(v)}>
                {t("回到這一版")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
