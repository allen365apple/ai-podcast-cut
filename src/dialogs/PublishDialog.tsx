// 最後更新：2026-12-29 02:30（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：上架台——左邊填這一集的資料，右邊是 AI 寫好、可以直接複製去貼的標題、描述欄、貼文與封面文字
import { useRef, type ReactNode } from "react";
import { Copy, ListTree, ScrollText, Send, Sparkles, TriangleAlert, Upload, X } from "lucide-react";
import { EMPTY_META, META_MAX, type Meta } from "../analysis/shownotes";
import { useT } from "../i18n";
import { useChapters } from "../store/chapters";
import { openDialog } from "../store/dialogs";
import { usePublish } from "../store/shownotes";
import { toast } from "../ui";
import { Button, EmptyState, Field, Hint, IconButton, Input, Modal, Textarea } from "../ui/index";

/**
 * 上架台。剪完、輸出完之後來這裡：左邊是這一集的資料（跟剪輯台一樣，材料在左、成品在右），
 * 右邊每一塊都是可以直接複製去貼的成品，改了會跟著專案存起來。
 */
export default function PublishDialog({ mediaId, onClose }: { mediaId: string; onClose: () => void }) {
  const t = useT();
  const meta = usePublish((s) => s.byMedia[mediaId]?.meta) ?? EMPTY_META;
  const result = usePublish((s) => s.byMedia[mediaId]?.result) ?? null;
  const picked = usePublish((s) => s.byMedia[mediaId]?.picked) ?? 0;
  const running = usePublish((s) => !!s.running[mediaId]);
  const pack = usePublish((s) => s.pack);
  const setMeta = usePublish((s) => s.setMeta);
  const edit = usePublish((s) => s.edit);
  const chapters = useChapters(mediaId).parts.length;
  const file = useRef<HTMLInputElement>(null);

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text);
    toast.success(t("已複製"));
  };
  const load = async (f: File) => {
    const why = usePublish.getState().importPack(await f.text());
    if (why) toast.error(t(why));
    else toast.success(t("規則包換好了，下次寫文案就照它的規則"));
  };
  const field = (key: keyof Meta, label: string, placeholder: string, hint?: string) => (
    <Field label={label} hint={hint}>
      {key === "episodeNo" ? (
        <Input value={meta[key]} maxLength={20} placeholder={placeholder} onChange={(e) => setMeta(mediaId, { [key]: e.target.value })} data-testid={`publish-${key}`} />
      ) : (
        <Textarea rows={2} value={meta[key]} maxLength={META_MAX} placeholder={placeholder} onChange={(e) => setMeta(mediaId, { [key]: e.target.value })} className="resize-y text-[13px] leading-relaxed" data-testid={`publish-${key}`} />
      )}
    </Field>
  );
  const at = result?.madeAt ? new Date(result.madeAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

  return (
    <Modal
      open
      onClose={onClose}
      title={t("上架台")}
      icon={Send}
      size="full"
      bodyClassName=""
      footer={
        <>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            className="hidden"
            data-testid="publish-pack-file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void load(f).catch((err) => toast.error(String(err)));
            }}
          />
          <span className="mr-auto min-w-0 truncate text-xs text-fg/45" data-testid="publish-by">
            {result ? [result.by, at].filter(Boolean).join("・") : ""}
          </span>
          <Button onClick={onClose}>{t("關閉")}</Button>
          <Button
            variant="primary"
            icon={Sparkles}
            loading={running}
            disabled={running}
            title={t("AI 會讀剪好的整集來寫。開始前會先問你用哪個 AI，用的是你自己的額度。")}
            onClick={() => openDialog("aiPick", { task: "shownotes" })}
            data-testid="publish-write"
          >
            {running ? t("AI 正在寫…") : result ? t("重寫") : t("寫文案")}
          </Button>
        </>
      }
    >
      <div className="flex h-[70vh] min-h-[420px] text-sm" data-testid="publish">
        <aside className="w-[300px] shrink-0 space-y-3 overflow-y-auto border-r border-fg/10 p-4">
          <div className="flex h-7 items-center gap-1.5" data-testid="publish-pack">
            <ScrollText size={14} className="shrink-0 text-fg/45" />
            <span className={`min-w-0 flex-1 truncate text-[12px] ${pack ? "text-fg/80" : "text-fg/45"}`}>{pack ? pack.name || t("已匯入規則包") : t("沒有規則包")}</span>
            <Hint text={t("規則包是你們節目自己的寫法：標題怎麼下、簡介多長、最後要接哪些固定段落。沒有也能寫，只是照一般的寫法。")} />
            <IconButton icon={Upload} label={t("匯入上架規則包（.json）")} onClick={() => file.current?.click()} />
            {pack && <IconButton icon={X} label={t("拿掉規則包，改用一般的寫法")} onClick={() => usePublish.getState().clearPack()} />}
          </div>
          {field("episodeNo", t("集數"), "12")}
          {field("guests", t("來賓"), t("名字、頭銜、社群帳號"), t("沒有來賓就空著。名字照這裡寫的為準。"))}
          {field("sponsor", t("工商"), t("廠商給的介紹與連結"), t("有業配才填。AI 只會用你貼的內容，不會自己寫宣傳詞。"))}
          {field("links", t("連結"), t("要附在描述欄的網址"), t("節目裡提到的書、文章，有網址就貼在這裡；AI 自己寫的網址一律不會用。"))}
          {field("notes", t("其他交代"), t("例如：這集是上下集的上集"))}
          <div className="flex items-center gap-1.5 text-[12px] text-fg/55" data-testid="publish-chapters">
            <ListTree size={14} className="shrink-0 text-fg/45" />
            <span className="min-w-0 flex-1">{chapters ? t("章節沿用剪輯時分好的 {n} 段", { n: chapters }) : t("還沒分析章節，AI 會自己分")}</span>
            <Hint text={t("剪輯時分析過章節的話，每一段在成品裡的時間會一起交給 AI，章節就照那一份寫。時間一律是剪完之後的時間。")} />
          </div>
        </aside>

        <div className="min-w-0 flex-1 space-y-5 overflow-y-auto p-4">
          {!result ? (
            <EmptyState
              icon={Send}
              title={running ? t("AI 正在寫上架文案") : t("還沒寫文案")}
              hint={running ? t("讀完整集大約一兩分鐘，可以先關掉這個視窗，寫好會通知你。") : t("左邊填好這一集的資料，按右下角的「寫文案」。AI 會讀剪好的整集，寫出標題、簡介、章節、貼文和封面文字。")}
            />
          ) : (
            <>
              {result.confirmations.length > 0 && (
                <Block title={t("要你看一眼：{n} 件", { n: result.confirmations.length })} testid="publish-confirm">
                  <ul className="space-y-1">
                    {result.confirmations.map((c, i) => (
                      <li key={i} className="flex gap-1.5 text-[12px] leading-relaxed text-fg/75">
                        <TriangleAlert size={12} className="mt-1 shrink-0 text-warning" />
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                </Block>
              )}

              <Block title={t("標題")} testid="publish-titles">
                {result.titles.map((x, i) => (
                  <div key={i} className={`flex min-h-8 items-center gap-2 rounded px-1.5 ${i === picked ? "bg-fg/8" : ""}`}>
                    <button type="button" role="radio" aria-checked={i === picked} title={t("用這個標題")} onClick={() => edit(mediaId, { picked: i })} className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-fg/25 hover:border-fg/60">
                      {i === picked && <span className="h-2.5 w-2.5 rounded-full bg-accent" />}
                    </button>
                    <span className="min-w-0 flex-1 text-[13px]">{x.text}</span>
                    <span className="w-24 shrink-0 truncate text-right text-[11px] text-fg/40" title={x.label}>
                      {x.label}
                    </span>
                    <IconButton icon={Copy} label={t("複製這個標題")} onClick={() => copy(x.text)} />
                  </div>
                ))}
              </Block>

              <Block title={pack?.descLabel || t("節目描述欄")} onCopy={() => copy(result.description)} testid="publish-desc">
                <Textarea rows={14} value={result.description} onChange={(e) => edit(mediaId, { description: e.target.value })} className="resize-y text-[13px] leading-relaxed" />
              </Block>

              <Block title={pack?.postLabel || t("社群貼文")} onCopy={() => copy(result.post)} testid="publish-post">
                <Textarea rows={10} value={result.post} onChange={(e) => edit(mediaId, { post: e.target.value })} className="resize-y text-[13px] leading-relaxed" />
              </Block>

              <Block
                title={t("封面文字")}
                hint={picked > 0 ? t("封面文字是照第一個標題寫的。要用別的標題，重寫時交代 AI 用哪一個。") : undefined}
                onCopy={() => copy([result.cover.episode, result.cover.main, result.cover.sub].filter(Boolean).join("\n"))}
                testid="publish-cover"
              >
                {(
                  [
                    [t("集數"), result.cover.episode],
                    [t("主標"), result.cover.main],
                    [t("副標"), result.cover.sub],
                  ] as const
                ).map(([k, v]) =>
                  v ? (
                    <div key={k} className="flex min-h-8 items-center gap-2 px-1.5">
                      <span className="w-10 shrink-0 text-[11px] text-fg/40">{k}</span>
                      <span className="min-w-0 flex-1 text-[13px]">{v}</span>
                      <IconButton icon={Copy} label={t("複製")} onClick={() => copy(v)} />
                    </div>
                  ) : null,
                )}
              </Block>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** 一塊成品：名字在左，複製在右。 */
function Block({ title, hint, onCopy, testid, children }: { title: string; hint?: string; onCopy?: () => void; testid: string; children: ReactNode }) {
  const t = useT();
  return (
    <section className="space-y-1.5" data-testid={testid}>
      <div className="flex h-7 items-center gap-1">
        <span className="text-[12px] text-fg/70">{title}</span>
        {hint && <Hint text={hint} />}
        {onCopy && <IconButton icon={Copy} label={t("複製整塊")} className="ml-auto" onClick={onCopy} />}
      </div>
      {children}
    </section>
  );
}
