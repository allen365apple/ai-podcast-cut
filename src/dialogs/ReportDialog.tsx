// 最後更新：2026-12-29 20:15（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：回報問題的視窗，看過整份內容再送出，開成公開的 GitHub issue
import { useMemo, useState } from "react";
import { Bug, Check, Copy, ExternalLink, Send } from "lucide-react";
import { api, type Reported } from "../api";
import { TEAM_ISSUES_URL } from "../brand";
import { useT } from "../i18n";
import { OUTCOME_TEXT } from "../journal/share";
import { bodyOf, extras, machine, TEXT_MAX, TITLE_MAX } from "../report/compose";
import { troubles } from "../report/log";
import { scrub } from "../report/scrub";
import { useProject } from "../store/project";
import { copyToClipboard } from "../ui";
import { Button, Field, Icon, Input, Modal, Textarea } from "../ui/index";

const NAME_KEY = "aicut:report-name";
const savedName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
};

/** 不小心關掉，打到一半的還在；送出就清掉。 */
let draft = { title: "", text: "" };

export default function ReportDialog({ title: t0, text: x0, onClose }: { title?: string; text?: string; onClose: () => void }) {
  const t = useT();
  // 專案和音檔的名字多半就是集名
  const names = useMemo(() => {
    const s = useProject.getState();
    return [s.name ?? "", ...s.media.flatMap((m) => [m.name, m.name.replace(/\.[^.]+$/, "")])];
  }, []);
  const [title, setTitle] = useState(() => (t0 ? scrub(t0, names) : draft.title));
  const [text, setText] = useState(() => (x0 ? scrub(x0, names) : draft.text));
  const [name, setName] = useState(savedName);
  const [errors] = useState(troubles);
  const [attach, setAttach] = useState(true);
  const [now] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<Reported | null>(null);
  const [old, setOld] = useState(false);

  const extra = extras({ version: `${__APP_VERSION__}（${__APP_COMMIT__}）`, machine: machine(navigator.userAgent), name, troubles: attach ? errors : [], now, names });
  const body = bodyOf(text, extra);
  const edit = (next: Partial<typeof draft>) => {
    draft = { title, text, ...next };
    if (next.title !== undefined) setTitle(next.title);
    if (next.text !== undefined) setText(next.text);
  };

  const send = async () => {
    setBusy(true);
    setOld(false);
    try {
      localStorage.setItem(NAME_KEY, name.trim());
    } catch {
      /* 記不住就下次再填 */
    }
    try {
      const r = await api.reportSend(title.trim(), body);
      setSent(r);
      if (r.result === "ok") draft = { title: "", text: "" };
    } catch {
      setOld(true);
    }
    setBusy(false);
  };

  if (sent?.result === "ok")
    return (
      <Modal title={t("回報問題")} icon={Bug} size="sm" onClose={onClose} footer={<Button onClick={onClose}>{t("關閉")}</Button>}>
        <div className="flex items-center gap-2 px-5 py-6 text-[13px] text-fg/85" role="status" data-testid="report-sent">
          <Icon icon={Check} size={16} className="text-success" />
          <span className="flex-1">{sent.number ? t("送出了，編號 #{n}", { n: sent.number }) : t("送出了")}</span>
          {sent.number && (
            <Button icon={ExternalLink} onClick={() => void api.openExternal(`${TEAM_ISSUES_URL}/${sent.number}`)}>
              {t("打開來看")}
            </Button>
          )}
        </div>
      </Modal>
    );

  const why = old ? t("這個功能要先換上新版的程式") : sent ? t(sent.result === "full" ? "今天的回報太多了，明天再送" : OUTCOME_TEXT[sent.result]) : "";
  return (
    <Modal
      title={t("回報問題")}
      icon={Bug}
      size="md"
      onClose={onClose}
      bodyClassName="max-h-[70vh] space-y-3 overflow-y-auto px-5 py-4"
      footer={
        <>
          {why && (
            <span className="mr-auto text-xs text-danger" role="alert" data-testid="report-why">
              {t("沒有送出：{why}", { why })}
            </span>
          )}
          {why && (
            <Button variant="ghost" icon={Copy} onClick={() => void copyToClipboard(`${title.trim()}\n\n${body}`, t("已複製"))}>
              {t("複製整份")}
            </Button>
          )}
          <Button icon={Send} loading={busy} disabled={!title.trim() || !text.trim()} onClick={() => void send()} data-testid="report-send">
            {t("送出")}
          </Button>
        </>
      }
    >
      <p className="text-xs leading-relaxed text-warning" data-testid="report-public">
        {t("會公開在 GitHub，誰都看得到。不要寫來賓名字和還沒上架的內容。")}
      </p>
      <Field label={t("哪裡壞了")}>
        <Input value={title} maxLength={TITLE_MAX} autoFocus={!title} onChange={(e) => edit({ title: e.target.value })} placeholder={t("例如：按分割沒有反應")} data-testid="report-title" />
      </Field>
      <Field label={t("怎麼發生的")}>
        <Textarea value={text} maxLength={TEXT_MAX} rows={9} onChange={(e) => edit({ text: e.target.value })} placeholder={t("你做了什麼、看到什麼、本來應該怎樣")} data-testid="report-text" />
      </Field>
      <Field label={t("你的稱呼（可以不填）")}>
        <Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} data-testid="report-name" />
      </Field>
      <div>
        <div className="mb-1 flex items-center justify-between text-xs text-fg/60">
          <span>{t("一起附上")}</span>
          {errors.length > 0 && (
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} data-testid="report-attach" />
              {t("最近的錯誤訊息")}
            </label>
          )}
        </div>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-inset px-3 py-2 text-xs leading-5 text-fg/70" data-testid="report-extra">
          {extra}
        </pre>
      </div>
    </Modal>
  );
}
