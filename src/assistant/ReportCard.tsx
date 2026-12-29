// 最後更新：2026-12-29 20:31（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：對話裡的回報卡片，看過才送、送過收成一行
// AI 寫好的回報。照 T3 Code 的做法：卡片上看到的就是會送出去的全部，按送出才會送；決定之後收成一行，點開還看得到內容。
import { useState } from "react";
import { Bug, Check, ChevronDown, ChevronRight, ExternalLink, Minus } from "lucide-react";
import { api } from "../api";
import { TEAM_ISSUES_URL } from "../brand";
import { useT } from "../i18n";
import { bodyOf, draftText, extras, fieldsOf, talkOf, titleOf, type Draft } from "../report/compose";
import { troubles } from "../report/log";
import { privateNames, sendReport, thisMachine, useReporter } from "../report/send";
import { useChat } from "../store/chat";
import { Button, Icon, IconButton, Input, Switch } from "../ui/index";
import type { Part } from "./record";

type Report = Extract<Part, { kind: "report" }>;

export default function ReportCard({ part, mediaId, msgId }: { part: Report; mediaId: string; msgId: string }) {
  return part.status === "pending" ? <Pending part={part} mediaId={mediaId} msgId={msgId} /> : <Done part={part} />;
}

function Done({ part }: { part: Report }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const sent = part.status === "sent";
  return (
    <div data-testid="ai-report-done" data-status={part.status}>
      <div className="flex items-center gap-1.5 text-xs text-fg/60">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-w-0 items-center gap-1.5 hover:text-fg/90">
          <Icon icon={sent ? Check : Minus} size={12} className="shrink-0" />
          <span className="truncate">{sent ? (part.number ? t("回報送出了 · #{n}", { n: part.number }) : t("回報送出了")) : t("回報沒有送出")}</span>
          <Icon icon={open ? ChevronDown : ChevronRight} size={12} className="shrink-0" />
        </button>
        {!!part.number && <IconButton icon={ExternalLink} label={t("打開來看")} iconSize={12} box="w-6 h-6" onClick={() => void api.openExternal(`${TEAM_ISSUES_URL}/${part.number}`)} />}
      </div>
      {open && (
        <div className="mt-1.5 space-y-2 pl-[18px] text-[13px]">
          <Fields draft={part.draft} />
          {part.body && <Raw>{part.body}</Raw>}
        </div>
      )}
    </div>
  );
}

function Pending({ part, mediaId, msgId }: { part: Report; mediaId: string; msgId: string }) {
  const t = useT();
  const [name, setName] = useReporter();
  const [withTalk, setWithTalk] = useState(false);
  const [withErrors, setWithErrors] = useState(true);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  const [names] = useState(privateNames);
  // 卡片出現那時候的錯誤；之後才冒出來的跟這件事無關
  const [errors] = useState(() => troubles().filter((x) => x.at <= part.at));
  const messages = useChat((s) => s.threads[mediaId]?.messages);
  const talk = talkOf(messages ?? [], msgId, part.draft.turns, names);
  const extra = extras({ ...thisMachine(), name, troubles: withErrors ? errors : [], now: part.at, names });
  const settle = (done: Partial<Report>) => useChat.getState().report(mediaId, msgId, part.id, done);

  const send = async () => {
    const body = bodyOf(draftText(part.draft), extra, withTalk ? talk : "");
    setBusy(true);
    setWhy("");
    const r = await sendReport(titleOf(part.draft), body);
    setBusy(false);
    if ("why" in r) setWhy(r.why);
    else settle({ status: "sent", number: r.number, body: bodyOf("", extra, withTalk ? talk : "").replace(/^---\n\n/, "") });
  };

  return (
    <section aria-label={t("回報問題")} className="space-y-3 rounded-lg border border-fg/10 bg-fg/[0.03] p-3 text-[13px]" data-testid="ai-report">
      <div>
        <h3 className="flex items-center gap-1.5 font-medium text-fg">
          <Icon icon={Bug} size={14} className="shrink-0 text-fg/60" />
          {t("要送出這份回報嗎？")}
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-fg/60">{t("會公開在 GitHub，不要有來賓名字和還沒上架的內容。送出去的就是下面這些，按送出才會送。")}</p>
      </div>
      <Fields draft={part.draft} />
      {talk && <Toggle label={t("附上對話")} hint={t("最近 {n} 輪你和 AI 講的話，也會公開", { n: part.draft.turns })} on={withTalk} onChange={setWithTalk} disabled={busy} />}
      {withTalk && <Raw testid="ai-report-talk">{talk}</Raw>}
      {errors.length > 0 && <Toggle label={t("附上錯誤訊息")} hint={t("最近 {n} 則", { n: errors.length })} on={withErrors} onChange={setWithErrors} disabled={busy} />}
      <Raw testid="ai-report-extra">{extra}</Raw>
      <Input value={name} maxLength={40} disabled={busy} onChange={(e) => setName(e.target.value)} aria-label={t("你的稱呼（可以不填）")} placeholder={t("你的稱呼（可以不填）")} data-testid="ai-report-name" />
      {why && (
        <p role="alert" className="text-xs leading-relaxed text-danger" data-testid="ai-report-why">
          {t("沒有送出：{why}", { why })}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={() => settle({ status: "declined" })} data-testid="ai-report-no">
          {t("不送")}
        </Button>
        <Button loading={busy} onClick={() => void send()} data-testid="ai-report-send">
          {t("送出")}
        </Button>
      </div>
    </section>
  );
}

function Fields({ draft }: { draft: Draft }) {
  const t = useT();
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 leading-relaxed">
      {fieldsOf(draft).map((x) => (
        <div key={x.label} className="contents">
          <dt className="text-fg/50">{t(x.label)}</dt>
          <dd className="min-w-0 whitespace-pre-wrap break-words text-fg/90">{x.label === "種類" ? t(x.value) : x.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Toggle({ label, hint, on, onChange, disabled }: { label: string; hint: string; on: boolean; onChange: (on: boolean) => void; disabled: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block text-fg/90">{label}</span>
        <span className="block text-xs text-fg/50">{hint}</span>
      </span>
      <Switch label={label} on={on} onChange={onChange} disabled={disabled} />
    </div>
  );
}

/** 會送出去的字；只拿掉 GitHub 排版用的 ``` 那兩行。 */
function Raw({ children, testid }: { children: string; testid?: string }) {
  return (
    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-inset px-2.5 py-2 text-xs leading-5 text-fg/70" data-testid={testid}>
      {children.replace(/^```\n?/gm, "").trimEnd()}
    </pre>
  );
}
