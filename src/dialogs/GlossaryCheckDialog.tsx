// 最後更新：2026-12-29 01:44（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：照詞表檢查多了「請 AI 校對」：AI 列出詞表沒有的錯字，一組一組決定、可以順手加進詞表；對不到位置的也會說
import { useMemo } from "react";
import { ArrowRight, BookMarked, BookPlus, ListChecks, Sparkles, Undo2, X } from "lucide-react";
import { findFixes, fromSettings, mergeGlossary, tally, toSettings, type Fix, type Tally } from "../analysis/glossary";
import { proofFixes, trimPair } from "../analysis/proof";
import { seekSrc } from "../engine/player";
import { useT } from "../i18n";
import { fixNow, revertRun, useGlossaryRun } from "../pipeline/glossary";
import { useProof } from "../pipeline/proof";
import { openDialog } from "../store/dialogs";
import { useSettings } from "../store/settings";
import { useTranscript } from "../store/transcript";
import { formatMs } from "../time";
import { toast } from "../ui";
import { Button, EmptyState, Hint, IconButton, Modal } from "../ui/index";

/**
 * 照詞表把這一集的逐字稿找一遍。
 * 確定的錯字可以一次改掉；錯字本身也是常用詞的（詞表裡後面加 ? 的）一處一處看過再改；
 * 改字不進復原紀錄，所以剛改的那一次留一顆「改回去」。
 */
export default function GlossaryCheckDialog({ mediaId, onClose }: { mediaId: string; onClose: () => void }) {
  const t = useT();
  const hot = useSettings((s) => s.s.hotwords);
  const fix = useSettings((s) => s.s.corrections);
  const transcript = useTranscript((s) => s.byMedia[mediaId]);
  const last = useGlossaryRun((s) => s.runs[mediaId]);
  const run = last && transcript && last.after === transcript ? last : null;

  const entries = useMemo(() => fromSettings(hot, fix), [hot, fix]);
  const fixes = useMemo(() => (transcript ? findFixes(transcript, entries) : []), [transcript, entries]);
  const sure = fixes.filter((f) => !f.ask && f.next);
  const asks = fixes.filter((f) => f.ask && f.next);
  const stuck = fixes.filter((f) => !f.next);
  const noWrongs = !entries.some((e) => e.wrongs.length);
  // AI 校對提的：詞表沒管到的才列在這裡
  const save = useSettings((s) => s.save);
  const list = useProof((s) => s.lists[mediaId]);
  const reading = useProof((s) => !!s.running[mediaId]);
  const drop = useProof((s) => s.drop);
  const why = useMemo(() => new Map((list ?? []).map((x) => [x.wrong, x.why])), [list]);
  const found = useMemo(() => (transcript && list?.length ? proofFixes(transcript, list, entries, fixes) : { fixes: [], lost: [] }), [transcript, list, entries, fixes]);
  const ai = found.fixes.filter((f) => f.next);
  // 找到了但字數塞不進去的，跟詞表那邊塞不進去的放一起
  const byHand = [...stuck, ...found.fixes.filter((f) => !f.next)];
  const lost = found.lost;
  const learn = (wrong: string, right: string) => {
    const p = trimPair(wrong, right);
    void save(toSettings(mergeGlossary(entries, [{ right: p.right, wrongs: [{ text: p.wrong, ask: p.ask }] }])));
    drop(mediaId, wrong);
    toast.success(p.ask ? t("加進詞表了：以後出現「{w}」會列出來問你", { w: p.wrong }) : t("加進詞表了：以後「{w}」會自動改成「{r}」", { w: p.wrong, r: p.right }));
  };

  const apply = (list: readonly Fix[]) => {
    const n = fixNow(mediaId, list);
    if (n) toast.success(t("改了 {n} 處", { n }));
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t("照詞表檢查")}
      icon={ListChecks}
      size="lg"
      footer={
        <>
          <Button variant="ghost" icon={BookMarked} onClick={() => openDialog("glossary")}>
            {t("詞表")}
          </Button>
          <Button
            icon={Sparkles}
            loading={reading}
            disabled={reading || !transcript}
            title={t("詞表上沒有的錯字（新來賓的名字、同音字）請 AI 讀一遍找出來。會先問你用哪個 AI；找到的只列出來，不會直接改。")}
            onClick={() => openDialog("aiPick", { task: "proof" })}
            data-testid="ai-proof"
          >
            {reading ? t("AI 正在校對…") : t("請 AI 校對")}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t("關閉")}
          </Button>
        </>
      }
    >
      <div className="max-h-[62vh] space-y-4 overflow-y-auto pr-1 text-sm" data-testid="glossary-check">
        <Hint inTitle text={t("照詞表找這一集逐字稿裡的錯字。確定的可以一次改掉；錯字本身也是常用詞的，一處一處看過再改。")} />

        {run && (
          <section className="space-y-1.5" data-testid="glossary-run">
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-fg/70">{t("剛才改了 {n} 處", { n: run.count })}</span>
              <Button
                size="sm"
                variant="ghost"
                icon={Undo2}
                className="ml-auto"
                title={t("把剛才改的字全部改回原本的樣子")}
                onClick={() => {
                  if (revertRun(mediaId)) toast.info(t("改回去了"));
                }}
              >
                {t("改回去")}
              </Button>
            </div>
            <Pairs list={tally2(run.changes)} />
          </section>
        )}

        {sure.length > 0 && (
          <section className="space-y-1.5" data-testid="glossary-sure">
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-fg/70">{t("可以直接改：{n} 處", { n: sure.length })}</span>
              <Button size="sm" variant="primary" className="ml-auto" onClick={() => apply(sure)}>
                {t("全部改掉")}
              </Button>
            </div>
            <Pairs list={tally(sure)} />
          </section>
        )}

        {asks.length > 0 && (
          <section className="space-y-1" data-testid="glossary-asks">
            <div className="text-[12px] text-fg/70">{t("要看上下文：{n} 處", { n: asks.length })}</div>
            {groups(asks).map((g) => (
              <div key={`${g[0].wrong}>${g[0].right}`} className="space-y-0.5" data-group={g[0].wrong}>
                <div className="flex h-7 items-center gap-2 border-t border-fg/8 pt-1">
                  <Pairs list={[{ wrong: g[0].wrong, right: g[0].right, ask: true, count: g.length }]} />
                  {g.length > 1 && (
                    <Button size="sm" variant="ghost" className="ml-auto" title={t("下面這幾處看過都沒問題，一次改掉")} onClick={() => apply(g)}>
                      {t("這 {n} 處都改", { n: g.length })}
                    </Button>
                  )}
                </div>
                {g.slice(0, SHOWN).map((f) => (
                  <Line key={f.key} fix={f} action={<Button size="sm" onClick={() => apply([f])}>{t("改")}</Button>} />
                ))}
                {g.length > SHOWN && <div className="pl-1 text-[11px] text-fg/40">{t("還有 {n} 處", { n: g.length - SHOWN })}</div>}
              </div>
            ))}
          </section>
        )}

        {lost.length > 0 && (
          <div className="flex items-center gap-1 text-[12px] text-fg/50" data-testid="glossary-lost" title={lost.map((x) => `${x.wrong} → ${x.right}`).join("\n")}>
            {t("AI 另外提了 {n} 個，但逐字稿裡找不到它說的那幾個字", { n: lost.length })}
            <Hint text={t("AI 沒有照抄逐字稿的字，程式對不到位置。滑到這一行可以看它提了什麼。")} />
          </div>
        )}

        {byHand.length > 0 && (
          <section className="space-y-1" data-testid="glossary-stuck">
            <div className="flex items-center gap-1 text-[12px] text-fg/70">
              {t("要自己改：{n} 處", { n: byHand.length })}
              <Hint text={t("正確的寫法比辨識出來的字還少，程式沒辦法在不動時間的情況下塞進去。按時間跳過去，在逐字稿上直接改。")} />
            </div>
            {byHand.map((f) => (
              <Line key={f.key} fix={f} />
            ))}
          </section>
        )}

        {ai.length > 0 && (
          <section className="space-y-1" data-testid="glossary-ai">
            <div className="flex items-center gap-1 text-[12px] text-fg/70">
              {t("AI 覺得可能聽錯：{n} 處", { n: ai.length })}
              <Hint text={t("這些是 AI 讀上下文猜的，不一定對。看過再改；之後還會出現的，按書本圖示加進詞表，下一集就自動改。")} />
            </div>
            {groups(ai).map((g) => (
              <div key={`${g[0].wrong}>${g[0].right}`} className="space-y-0.5" data-group={g[0].wrong}>
                <div className="flex h-7 items-center gap-1 border-t border-fg/8 pt-1" title={why.get(g[0].wrong) || undefined}>
                  <Pairs list={[{ wrong: g[0].wrong, right: g[0].right, ask: true, count: g.length }]} />
                  <span className="min-w-0 flex-1 truncate pl-2 text-[11px] text-fg/40">{why.get(g[0].wrong)}</span>
                  {g.length > 1 && (
                    <Button size="sm" variant="ghost" title={t("下面這幾處看過都沒問題，一次改掉")} onClick={() => apply(g)}>
                      {t("這 {n} 處都改", { n: g.length })}
                    </Button>
                  )}
                  <IconButton icon={BookPlus} label={t("加進詞表，下一集遇到同樣的錯字就不用再問 AI")} onClick={() => learn(g[0].wrong, g[0].right)} />
                  <IconButton icon={X} label={t("AI 猜錯了，不用改")} onClick={() => drop(mediaId, g[0].wrong)} />
                </div>
                {g.slice(0, SHOWN).map((f) => (
                  <Line key={f.key} fix={f} action={<Button size="sm" onClick={() => apply([f])}>{t("改")}</Button>} />
                ))}
                {g.length > SHOWN && <div className="pl-1 text-[11px] text-fg/40">{t("還有 {n} 處", { n: g.length - SHOWN })}</div>}
              </div>
            ))}
          </section>
        )}

        {!fixes.length && !run && !found.fixes.length && !lost.length && (
          <EmptyState
            icon={ListChecks}
            title={noWrongs ? t("詞表還沒填「常聽錯成」") : t("這一集沒有詞表上的錯字")}
            hint={
              list && !reading
                ? t("AI 也沒有找到別的。")
                : noWrongs
                  ? t("在詞表裡每個詞的右邊，填它常被聽錯成什麼，這裡才找得到。也可以按下面的「請 AI 校對」。")
                  : t("詞表上有的錯字都改好了，或這一集沒有出現。詞表上沒有的，可以按下面的「請 AI 校對」。")
            }
          />
        )}
      </div>
    </Modal>
  );
}

/** 同一個錯字的列在一起（多的排前面），一組最多先列這麼多處。 */
const SHOWN = 30;
function groups(list: readonly Fix[]): Fix[][] {
  const by = new Map<string, Fix[]>();
  for (const f of list) {
    const k = `${f.wrong}\u0000${f.right}`;
    const cur = by.get(k);
    if (cur) cur.push(f);
    else by.set(k, [f]);
  }
  return [...by.values()].sort((a, b) => b.length - a.length);
}

/** 同一組「錯 → 對」分幾次改的，加成一筆。 */
function tally2(list: readonly Tally[]): Tally[] {
  const by = new Map<string, Tally>();
  for (const x of list) {
    const k = `${x.wrong}\u0000${x.right}`;
    const cur = by.get(k);
    by.set(k, cur ? { ...cur, count: cur.count + x.count } : { ...x });
  }
  return [...by.values()].sort((a, b) => b.count - a.count);
}

function Pairs({ list }: { list: readonly Tally[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
      {list.map((x) => (
        <span key={`${x.wrong}>${x.right}`} className="inline-flex items-center gap-1">
          <span className="text-fg/50">{x.wrong}</span>
          <ArrowRight size={11} className="text-fg/30" />
          <span>{x.right}</span>
          <span className="tabular-nums text-fg/40">×{x.count}</span>
        </span>
      ))}
    </div>
  );
}

/** 一處：時間（按了跳過去聽）、那一句（錯字標出來）、要改成什麼。 */
function Line({ fix, action }: { fix: Fix; action?: React.ReactNode }) {
  const t = useT();
  // 句子很長的只留錯字前後一小段
  const head = fix.text.slice(Math.max(0, fix.a - 18), fix.a);
  const tail = fix.text.slice(fix.b, fix.b + 18);
  return (
    <div className="flex min-h-8 items-center gap-2 text-[12px]" data-fix={fix.key}>
      <button type="button" title={t("跳到這裡聽")} onClick={() => seekSrc(fix.startMs)} className="shrink-0 rounded-sm px-1 tabular-nums text-fg/50 hover:bg-fg/8 hover:text-fg">
        {formatMs(fix.startMs, { millis: false })}
      </button>
      <span className="min-w-0 flex-1 truncate text-fg/60">
        {fix.a > 18 && "…"}
        {head}
        <span className="rounded-sm bg-warning/20 px-0.5 text-fg">{fix.text.slice(fix.a, fix.b)}</span>
        {tail}
        {fix.b + 18 < fix.text.length && "…"}
      </span>
      <ArrowRight size={11} className="shrink-0 text-fg/30" />
      <span className="shrink-0">{fix.right}</span>
      {action}
    </div>
  );
}
