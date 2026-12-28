// 最後更新：2026-12-29 01:44（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：領域詞改成詞表：每個詞可以填常聽錯成什麼、可以匯入詞表檔、可以檢查這一集
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpToLine, BookMarked, Copy, CircleHelp, FileUp, ListChecks, Plus, X } from "lucide-react";
import {
  fromSettings,
  importGlossary,
  mergeGlossary,
  parseGlossary,
  promptCount,
  serializeGlossary,
  tidy,
  toSettings,
  type Entry,
  type Wrong,
} from "../analysis/glossary";
import { suggestHotwords } from "../analysis/hotwords";
import { Button, EmptyState, Hint, IconButton, Input, Modal, Textarea } from "../ui/index";
import { copyToClipboard, toast } from "../ui";
import { useT } from "../i18n";
import { openDialog } from "../store/dialogs";
import { useProject } from "../store/project";
import { useSettings } from "../store/settings";
import { useTranscript } from "../store/transcript";

const wrongsText = (ws: readonly Wrong[]) => ws.map((w) => w.text + (w.ask ? "?" : "")).join("、");

/**
 * 詞表：人名、產品名、術語。一個詞兩件事 ——
 * 左邊「正確的寫法」在辨識之前提示辨識器；右邊「常聽錯成什麼」在辨識之後把逐字稿改回來。
 * 辨識器一次只記得住最前面那一小段，所以清單有一條線：線上面的兩件事都做，線下面的只改字。
 */
export default function HotwordsDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const hot = useSettings((s) => s.s.hotwords);
  const fix = useSettings((s) => s.s.corrections);
  const save = useSettings((s) => s.save);
  const mediaId = useProject((s) => s.activeMediaId);
  const transcript = useTranscript((s) => (mediaId ? s.byMedia[mediaId] : undefined));
  const [draft, setDraft] = useState("");
  const [bulk, setBulk] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const entries = useMemo(() => fromSettings(hot, fix), [hot, fix]);
  const fits = promptCount(entries);
  const wrongs = entries.reduce((n, e) => n + e.wrongs.length, 0);
  const suggestions = useMemo(
    () =>
      transcript
        ? suggestHotwords(
            transcript.words,
            entries.map((e) => e.right),
          )
        : [],
    [transcript, entries],
  );

  const commit = (next: readonly Entry[]) => save(toSettings(tidy(next)));

  const add = async (value: string) => {
    const right = value.trim();
    if (!right) return;
    const had = entries.some((e) => e.right.toLowerCase() === right.toLowerCase());
    if (had) toast.info(t("「{w}」已經在清單裡了", { w: right }));
    else await commit(mergeGlossary(entries, parseGlossary(right)));
    setDraft("");
  };

  const load = async (f: File) => {
    const got = importGlossary(await f.text(), f.name);
    if (!got.entries.length) {
      toast.error(t("這個檔裡找不到詞"));
      return;
    }
    const before = entries.length;
    const next = mergeGlossary(entries, got.entries);
    await commit(next);
    // 只算這次新加進來的（已經有的錯字照原本的標記，沒有動）
    const had = new Set(entries.flatMap((e) => e.wrongs.map((w) => w.text.toLowerCase())));
    const asks = next.reduce((n, e) => n + e.wrongs.filter((w) => w.ask && !had.has(w.text.toLowerCase())).length, 0);
    const parts = [t("匯入 {n} 個詞（新的 {k} 個）", { n: got.entries.length, k: next.length - before })];
    if (asks) parts.push(t("{n} 個錯字寫法標成要看上下文", { n: asks }));
    if (got.skipped) parts.push(t("{n} 列寫法太複雜，只收了正確的寫法", { n: got.skipped }));
    toast.success(parts.join("；"));
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t("詞表")}
      icon={BookMarked}
      size="lg"
      footer={
        <>
          <input
            ref={file}
            type="file"
            accept=".md,.markdown,.txt,.csv,.tsv,text/plain,text/markdown,text/csv"
            className="hidden"
            data-testid="glossary-file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void load(f).catch((err) => toast.error(String(err)));
            }}
          />
          <Button variant="ghost" icon={FileUp} title={t("讀一個詞表檔，加進現在的清單；已經有的詞和標記不會被蓋掉。表格（.md）和 .csv 新加進來的錯字會先標 ?，不自動改；確定沒問題的再把 ? 拿掉。")} onClick={() => file.current?.click()}>
            {t("匯入詞表")}
          </Button>
          <Button variant="ghost" icon={Copy} disabled={!entries.length} title={t("複製整份，貼給夥伴就能用")} onClick={() => void copyToClipboard(serializeGlossary(entries), t("已複製"))}>
            {t("複製整份")}
          </Button>
          <Button variant="ghost" onClick={() => setBulk(bulk == null ? serializeGlossary(entries) : null)}>
            {bulk == null ? t("整份編輯") : t("回到清單")}
          </Button>
          {transcript && mediaId && (
            <Button icon={ListChecks} title={t("照詞表把這一集的逐字稿找一遍")} onClick={() => openDialog("glossaryCheck")}>
              {t("檢查這一集")}
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            {t("關閉")}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <Hint inTitle text={t("人名、產品名、術語。正確的寫法會在辨識前提示辨識器；填了「常聽錯成」的，辨識完自動改回來。")} />

        {bulk != null ? (
          <>
            <Textarea
              rows={14}
              value={bulk}
              spellCheck={false}
              placeholder={t("一行一個詞：正確的寫法 = 錯字、錯字?\n後面加 ? 的不會自動改，只列出來給你看\n沒有錯字就只寫正確的寫法")}
              onChange={(e) => setBulk(e.target.value)}
              className="font-mono text-[12px] leading-6"
            />
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-fg/45">{t("{n} 個詞", { n: parseGlossary(bulk).length })}</span>
              <Button
                size="sm"
                variant="primary"
                className="ml-auto"
                onClick={() => {
                  void commit(parseGlossary(bulk));
                  setBulk(null);
                  toast.success(t("已更新詞表"));
                }}
              >
                {t("套用")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                <Input
                  value={draft}
                  placeholder={t("正確的寫法，例如：林小芳、Kubo")}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) void add(draft);
                  }}
                />
              </span>
              <Button className="shrink-0 whitespace-nowrap" icon={Plus} disabled={!draft.trim()} onClick={() => void add(draft)}>
                {t("加入")}
              </Button>
            </div>

            {entries.length === 0 ? (
              <EmptyState icon={BookMarked} title={t("詞表還是空的")} hint={t("辨識器聽不對的字才需要加。有現成的詞表檔就按下面的「匯入詞表」。")} />
            ) : (
              <div className="max-h-[38vh] overflow-y-auto pr-1" data-testid="glossary-rows">
                {entries.map((e, i) => (
                  <div key={e.right}>
                    {i === fits && fits > 0 && (
                      <div className="my-1.5 flex items-center gap-2 text-[11px] text-fg/45" data-testid="glossary-line">
                        <span className="h-px flex-1 bg-fg/12" />
                        {t("辨識器只記得住上面 {n} 個，下面的只在辨識完改字", { n: fits })}
                        <span className="h-px flex-1 bg-fg/12" />
                      </div>
                    )}
                    <Row
                      entry={e}
                      canTop={i >= fits && i > 0}
                      onWrongs={(ws) => void commit(entries.map((x) => (x === e ? { ...x, wrongs: ws } : x)))}
                      onTop={() => void commit([e, ...entries.filter((x) => x !== e)])}
                      onRemove={() => void commit(entries.filter((x) => x !== e))}
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="text-[11px] tabular-nums text-fg/45">{t("{n} 個詞 · {m} 個錯字寫法", { n: entries.length, m: wrongs })}</div>

            {/* 從這一集的低信心字推薦 —— 沒有人憑空想得起來要加哪些字 */}
            <div className="space-y-1.5 rounded-md border border-fg/10 px-3 py-2">
              <div className="flex items-center gap-1.5 text-[11px] text-fg/60">
                <CircleHelp size={12} className="text-accent" />
                {t("從這一集挑（辨識信心低的字）")}
              </div>
              {!transcript ? (
                <div className="text-[11px] text-fg/40">{t("先分析一個音檔，這裡會列出辨識器沒把握的字。")}</div>
              ) : suggestions.length === 0 ? (
                <div className="text-[11px] text-fg/40">{t("這一集沒有明顯沒把握的字 —— 不用加也可以。")}</div>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {suggestions.map((s) => (
                    <button
                      key={s.text}
                      type="button"
                      title={t("出現 {n} 次 · 最低信心 {p}", { n: s.count, p: s.minProb.toFixed(2) })}
                      onClick={() => void add(s.text)}
                      className="inline-flex h-6 items-center gap-1 rounded-sm border border-accent/25 px-2 text-[12px] text-accent hover:bg-accent/10"
                    >
                      <Plus size={10} />
                      {s.text}
                      <span className="text-[10px] tabular-nums text-fg/40">×{s.count}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/** 一個詞一列：正確的寫法、常聽錯成什麼（離開輸入框或按 Enter 才存）、移到最前面、移除。 */
function Row({ entry, canTop, onWrongs, onTop, onRemove }: { entry: Entry; canTop: boolean; onWrongs: (ws: Wrong[]) => void; onTop: () => void; onRemove: () => void }) {
  const t = useT();
  const saved = wrongsText(entry.wrongs);
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const store = () => {
    const ws = parseGlossary(`${entry.right} = ${text}`)[0]?.wrongs ?? [];
    if (wrongsText(ws) === saved) setText(saved);
    else onWrongs(ws);
  };
  return (
    <div className="group flex h-8 items-center gap-2" data-row={entry.right}>
      <span className="w-36 shrink-0 truncate text-[13px]" title={entry.right}>
        {entry.right}
      </span>
      <span className="min-w-0 flex-1">
        <Input
          value={text}
          spellCheck={false}
          aria-label={t("「{w}」常聽錯成", { w: entry.right })}
          title={t("常聽錯成什麼，用「、」分開。後面加 ? 的不會自動改，只列出來給你看（那個錯字本身也是常用詞的時候用）。")}
          placeholder={t("常聽錯成…")}
          onChange={(e) => setText(e.target.value)}
          onBlur={store}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
          }}
        />
      </span>
      {canTop ? <IconButton icon={ArrowUpToLine} label={t("移到最前面（讓辨識器記得它）")} onClick={onTop} /> : <span className="w-7 shrink-0" />}
      <IconButton icon={X} label={t("移除「{w}」", { w: entry.right })} onClick={onRemove} />
    </div>
  );
}
