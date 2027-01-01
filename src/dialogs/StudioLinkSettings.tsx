// 最後更新：2027-01-02 04:15（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：這台電腦自己有工作台的，多一顆按鈕直接連
import { useCallback, useEffect, useState } from "react";
import { Laptop, Link2, Unlink } from "lucide-react";
import { api, errMessage, type StudioLink } from "../api";
import { Badge, Button, Field, Input, type BadgeTone } from "../ui/index";
import { toast } from "../ui";
import { useT } from "../i18n";
import { useSettings } from "../store/settings";
import { linkHost, linkNote, noteLink, onThisMac } from "../web/studioLink";

const PHASE: Record<Exclude<StudioLink["phase"], "off">, { text: string; tone: BadgeTone }> = {
  connecting: { text: "連線中", tone: "neutral" },
  online: { text: "已連接", tone: "success" },
  offline: { text: "連不上", tone: "warning" },
  revoked: { text: "要重新連接", tone: "warning" },
};

/** 舊的主程式沒有這個功能：回 null，整段不顯示。開著設定時每 2 秒看一次。 */
export function useStudioLink() {
  const [link, setLink] = useState<StudioLink | null>(null);
  useEffect(() => {
    let id = 0;
    let gone = false;
    const look = () =>
      api.studioLinkStatus().then(
        (s) => {
          if (gone) return;
          setLink(s);
          noteLink(s);
          id = window.setTimeout(look, 2000);
        },
        () => {},
      );
    void look();
    return () => {
      gone = true;
      window.clearTimeout(id);
    };
  }, []);
  return { link, setLink };
}

export default function StudioLinkSettings({ link, setLink }: { link: StudioLink; setLink: (s: StudioLink) => void }) {
  const t = useT();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const target = linkHost(code);

  const run = useCallback(
    async (job: () => Promise<StudioLink>) => {
      setBusy(true);
      try {
        const s = await job();
        setLink(s);
        noteLink(s);
        setCode("");
      } catch (e) {
        toast.error(errMessage(e));
      } finally {
        setBusy(false);
      }
    },
    [setLink],
  );

  const note = linkNote(link);
  const chatgpt = useSettings((x) => x.s.agent_backend === "codex");
  return (
    <>
      {link.phase !== "off" && (
        <div className="flex items-center gap-2">
          <Badge tone={PHASE[link.phase].tone}>{t(PHASE[link.phase].text)}</Badge>
          <span className="min-w-0 flex-1 truncate text-[13px] text-fg/80" title={link.host ?? ""}>
            {onThisMac(link.host) ? t("這台電腦") : link.host}
          </span>
          <Button variant="ghost" icon={Unlink} loading={busy} onClick={() => void run(api.studioLinkDisconnect)}>
            {t("中斷")}
          </Button>
        </div>
      )}
      {note && <div className="text-[12px] text-fg/55">{t(note)}</div>}
      {chatgpt && <div className="text-[12px] text-fg/45">{t("你的 Codex 個人規則會一起送給 ChatGPT")}</div>}
      {(link.phase === "off" || link.phase === "revoked") && link.here && (
        <Button icon={Laptop} loading={busy} onClick={() => void run(api.studioLinkLocal)}>
          {t("連接這台電腦的工作台")}
        </Button>
      )}
      {(link.phase === "off" || link.phase === "revoked") && (
        <Field
          label={t("連接碼")}
          hint={t("在網頁版的上架工作台按「連接剪輯台」，把那一行貼過來。之後你在網頁上按的 AI 工作，就用這台電腦的 Claude 或 ChatGPT 訂閱做。在這裡按「上架」，會把這一集的字幕、章節和填過的資料帶過去。")}
          error={code.trim() && !target ? t("這不是工作台的連接碼") : undefined}
        >
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (target) void run(() => api.studioLinkConnect(code.trim()));
            }}
          >
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="https://…" aria-label={t("連接碼")} spellCheck={false} autoComplete="off" className="flex-1" />
            <Button type="submit" icon={Link2} loading={busy} disabled={!target}>
              {target ? t("連接 {host}", { host: target }) : t("連接")}
            </Button>
          </form>
        </Field>
      )}
    </>
  );
}
