// 最後更新：2026-12-29 18:03（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：說明裡寫清楚會附上使用者名稱和電腦名稱
import { useEffect, useState } from "react";
import { Check, KeyRound, Loader2, RotateCw } from "lucide-react";
import { api } from "../api";
import { useT } from "../i18n";
import { Button, Icon, Input } from "../ui/index";
import { summaryLines, type CutNotes } from "./report";
import { needsKey, OUTCOME_TEXT, useShare } from "./share";

/** 貼金鑰的那一行。貼一次就記在這台電腦的鑰匙圈。 */
function KeyRow({ onSaved }: { onSaved?: () => void }) {
  const t = useT();
  const { repo, setToken } = useShare();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const save = async () => {
    if (!key.trim() || busy) return;
    setBusy(true);
    const r = await setToken(key);
    setBusy(false);
    if (r !== "ok") return setWhy(OUTCOME_TEXT[r]);
    setKey("");
    onSaved?.();
  };
  return (
    <div className="space-y-1 pl-6">
      <div className="flex items-center gap-2">
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          invalid={!!why}
          placeholder={t("貼上金鑰，只要一次")}
          title={t("GitHub 上 {repo} 的寫入金鑰，跟管理節目的人拿\n存在這台電腦的鑰匙圈，不會寫進檔案", { repo: repo ?? "" })}
          onChange={(e) => {
            setKey(e.target.value);
            setWhy(null);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            // 對話框的 Enter 是輸出
            e.preventDefault();
            e.stopPropagation();
            void save();
          }}
          data-testid="notes-key"
        />
        <Button icon={KeyRound} loading={busy} disabled={!key.trim()} className="shrink-0" onClick={() => void save()} data-testid="notes-key-save">
          {t("存金鑰")}
        </Button>
      </div>
      {why && (
        <div className="text-xs text-danger" role="alert">
          {t(why)}
        </div>
      )}
    </div>
  );
}

/** 要不要傳（或存）這一集的剪輯經驗。 */
export function NotesOption({ on, setOn, disabled }: { on: boolean; setOn: (v: boolean) => void; disabled: boolean }) {
  const t = useT();
  const { repo, hasToken, load } = useShare();
  useEffect(() => void load(), [load]);
  return (
    <>
      <label
        className="flex items-center gap-2"
        title={
          repo
            ? t("輸出完，把這一集每一刀剪了什麼、怎麼剪的傳到團隊的私人 GitHub，成品旁邊也留一份\n會附上你電腦的使用者名稱和電腦名稱，讓人知道是誰剪的\n裡面有被剪掉的話，不要公開")
            : t("把這一集每一刀剪了什麼、怎麼剪的整理成一個檔案，放在成品旁邊\n裡面有被剪掉的話，不要公開")
        }
      >
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} disabled={disabled} data-testid="keep-notes" />
        {repo ? t("傳送本集剪輯經驗供 AI 學習") : t("存下這一集的剪輯經驗，供 AI 學習")}
      </label>
      {repo && on && !hasToken && !disabled && <KeyRow />}
    </>
  );
}

/** 輸出完：這一集的幾行摘要、傳得怎麼樣。沒傳成不影響成品，可以在這裡再傳。 */
export function NotesResult({ notes, path, text }: { notes: CutNotes; path: string; text: string }) {
  const t = useT();
  const { repo, sending, sent, hasToken, send } = useShare();
  const again = () => void send(notes.episode.name, text);
  return (
    <div className="space-y-1.5">
      <div className="space-y-0.5 rounded-md bg-inset px-3 py-2 text-xs leading-5 text-fg/75" data-testid="cut-notes">
        {summaryLines(notes).map((l) => (
          <div key={l.key}>{t(l.key, l.vars)}</div>
        ))}
        <button type="button" className="block max-w-full truncate text-left text-fg/50 underline-offset-2 hover:text-fg/80 hover:underline" title={path} onClick={() => void api.openPath(path)}>
          {path.split(/[\\/]/).pop()}
        </button>
        {repo && (sending || sent) && (
          <div className="flex items-center gap-1.5 pt-1" role="status" data-testid="notes-sent">
            {sending ? (
              <>
                <Icon icon={Loader2} size={13} className="animate-spin" />
                {t("傳送中…")}
              </>
            ) : sent === "ok" ? (
              <>
                <Icon icon={Check} size={13} />
                {t("已經傳到 GitHub")}
              </>
            ) : (
              sent && (
                <>
                  <span className="text-danger">{t("沒有傳成：{why}", { why: t(OUTCOME_TEXT[sent]) })}</span>
                  {!needsKey(sent) && sent !== "public" && sent !== "no_repo" && (
                    <Button variant="ghost" icon={RotateCw} onClick={again} data-testid="notes-again">
                      {t("再傳一次")}
                    </Button>
                  )}
                </>
              )
            )}
          </div>
        )}
      </div>
      {repo && !sending && (needsKey(sent) || (!hasToken && sent !== "ok")) && <KeyRow onSaved={again} />}
    </div>
  );
}
