// 最後更新：2026-12-29 21:02（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：常用指令只寫短的、按下去放完整的一段；多一個「回報 Bug」
// AI 對話窗格：跟自己接的 AI（Claude、ChatGPT、Gemini、API 金鑰）聊這一集，也能請它動手剪。
// 預設開在最右邊，跟其他面板一樣可以拖走或浮著。右上角的機器人就是它的開關。
//
// 操作：Enter 送出、Shift+Enter 換行；AI 還在回的時候可以按停，也可以先打下一句排著；
// 回覆一路跟到最下面，往上捲去看前面的就不再自動捲；AI 做的修改列在回覆裡，可以整則復原。
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowRight, ArrowUp, Bot, Bug, Check, ChevronDown, ChevronRight, Copy, Ear, Lock, LockOpen, Reply as ReplyIcon, RotateCcw, Scissors, Square, SquarePen, Star, Terminal, Undo2, X, Zap, type LucideIcon } from "lucide-react";
import AiBackendSettings from "../dialogs/AiBackendSettings";
import { useT } from "../i18n";
import { aiLabel, choiceOf, EFFORT_LABEL } from "../llm/models";
import { DockFrame, DockHeader } from "../shell/DockPanel";
import { byRounds, canUndo, useChat, who } from "../store/chat";
import { useEdits } from "../store/edits";
import { useHear } from "../store/hear";
import { selectActiveMedia, useProject } from "../store/project";
import { aiName, aiState, isApiBackend, useSettings } from "../store/settings";
import { useTranscript } from "../store/transcript";
import { useUi } from "../store/ui";
import { copyToClipboard } from "../ui";
import { BrandIcon, brandOf, Button, Icon, IconButton, Popover, Spinner, Switch } from "../ui/index";
import { hearerOf } from "./hear";
import PickList from "./PickList";
import ReportCard from "./ReportCard";
import { replyTo, splitQuotes, withQuotes, type Quote } from "./quote";
import Rich from "./Rich";
import { handovers, sameAi, textOf, type Handover, type Msg, type Part } from "./record";

const close = () => useUi.getState().setAiOpen(false);
const NO_MSGS: Msg[] = [];
const NO_QUEUE: string[] = [];
const NO_QUOTES: Quote[] = [];
/** 離最下面這麼近就算「在最下面」，新的字進來會跟著捲。 */
const NEAR_END = 48;
const BOX_MAX = 200;

/** 常用指令：按鈕上只寫短的，按下去放進輸入框的是完整的那一段（可以先改再送）。 */
const STARTERS: { icon: LucideIcon; label: string; say: string }[] = [
  {
    icon: Scissors,
    label: "看如何縮減",
    say: "這一集有哪裡可以更精簡？列勾選項目給我。\n\n先把整集逐字稿讀完再挑，符合其中一項就可以：\n・重複：同一件事講了不只一次，留講得最好的那一次\n・離題：跟這一集的主題無關，拿掉也不影響後面\n・太拖：鋪陳太長、一直繞，重點很晚才出來\n・錄音狀況：試錄、找東西、講錯重來、被打斷\n\n笑點、有來有往的反應、後面會再提到的事先留著。每一段從完整的句子開始和結束，剪掉之後前後要接得起來。理由寫它符合哪一項；最建議剪的那一段，理由最前面寫「首選」。",
  },
  {
    icon: Star,
    label: "找開頭精華",
    say: "請推薦適合放在節目最開頭的精華，開勾選項目給我。\n\n先把整集逐字稿讀完再挑，符合其中一項就可以：\n・有笑點：有鋪陳、有反應，沒聽過前面也會笑\n・有趣：故事、比喻或反應出乎意料，讓人想聽下去\n・有意義：講出一個觀點或體悟，聽完有收穫\n・金句：最能代表這一集的一兩句話\n\n每一段最好在一分鐘以內，從話題開頭開始，在笑點或重點講完的地方結束，單獨拿出來聽也聽得懂。挑 5 到 8 段，理由寫它符合哪一項、好在哪裡；最推薦的那一段，理由最前面寫「首選」。",
  },
  // 說到一半的句子放最後：游標會停在那裡，直接接著打
  { icon: Bug, label: "回報 Bug", say: "我要回報剪輯台的 Bug。請幫我整理成回報卡片，我看過再送出；缺了重要的就先問我。\n\n發生什麼事：" },
];

export default function AiPanel() {
  const t = useT();
  const media = useProject(selectActiveMedia);
  const mediaId = media?.id ?? null;
  const messages = useChat((s) => (mediaId ? (s.threads[mediaId]?.messages ?? NO_MSGS) : NO_MSGS));
  const running = useChat((s) => s.running);
  const queue = useChat((s) => (mediaId ? (s.queue[mediaId] ?? NO_QUEUE) : NO_QUEUE));
  const quotes = useChat((s) => (mediaId ? (s.quotes[mediaId] ?? NO_QUOTES) : NO_QUOTES));
  const backend = useSettings((x) => x.s.agent_backend || "claude");
  const ready = useSettings((x) => aiState(backend, x) === "ready");
  const hasText = useTranscript((s) => !!(mediaId && s.byMedia[mediaId]?.sentences.length));
  const busy = !!running && running.mediaId === mediaId;
  // 換了 AI 的地方（畫面上的小提示，不存進對話）
  const changed = useMemo(() => new Map(handovers(messages).map((h) => [h.at, h])), [messages]);
  // 選了別的 AI 但還沒送下一句：先在最下面講一聲
  useSettings((x) => x.s);
  useSettings((x) => x.models[backend]);
  const last = [...messages].reverse().find((m) => m.role === "assistant" && m.by);
  const next: Handover | null = last?.by && !busy && ready && !sameAi({ by: last.by, ai: last.ai }, { by: who(backend), ai: backend }) ? { at: "", from: { by: last.by, ai: last.ai }, to: { by: who(backend), ai: backend } } : null;
  // ChatGPT、Gemini 用哪個模型要問它們的程式才知道：窗格一開就先問，不等人打開選單
  const probeAi = useSettings((x) => x.probeAi);
  useEffect(() => {
    if (byRounds(backend) && !useSettings.getState().models[backend]) void probeAi();
  }, [backend, probeAi]);
  const [draft, setDraft] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);

  // 新的內容進來：人在最下面才跟著捲
  useLayoutEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, busy, queue.length, next?.to.by]);
  // 換了一個錄音：回到最下面
  useLayoutEffect(() => {
    stick.current = true;
    setAway(false);
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [mediaId]);
  // 輸入框跟著內容長高
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(BOX_MAX, el.scrollHeight)}px`;
  }, [draft]);

  // 從逐字稿引用一段進來：直接就能打字
  const had = useRef(NO_QUOTES);
  useEffect(() => {
    if (quotes.length && quotes.length >= had.current.length && quotes !== had.current) box.current?.focus();
    had.current = quotes;
  }, [quotes, ready]);

  const onScroll = () => {
    const el = list.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END;
    stick.current = near;
    setAway(!near);
  };
  const toEnd = () => {
    const el = list.current;
    if (!el) return;
    stick.current = true;
    setAway(false);
    el.scrollTop = el.scrollHeight;
  };

  const send = (text = draft) => {
    if (!mediaId || !ready) return;
    const ask = text.trim();
    // 空的時候按送出：把排著的那一句送出去
    if (!ask) {
      if (!busy && queue.length) {
        const next = queue[0];
        useChat.getState().unqueue(mediaId, 0);
        useChat.getState().send(mediaId, next);
      }
      return;
    }
    stick.current = true;
    if (text !== draft) return useChat.getState().send(mediaId, ask);
    useChat.getState().send(mediaId, withQuotes(quotes, ask));
    quotes.forEach(() => useChat.getState().unquote(mediaId, 0));
    setDraft("");
  };

  /** 常用指令放進輸入框，可以先改再送。已經打了字就接在後面，不蓋掉。 */
  const fill = (say: string) => {
    setDraft((d) => (d.trim() ? `${d.trimEnd()}\n${say}` : say));
    // 等文字放進去再把游標移到最後
    requestAnimationFrame(() => {
      const el = box.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
      if (el) el.scrollTop = el.scrollHeight;
    });
  };

  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    // 注音、拼音選字時的 Enter 是「選這個字」，不是送出
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    send();
  };

  const frame = { label: t("AI 助手"), testid: "ai" } as const;
  const lastAsk = (i: number) => textOf(messages[i - 1] ?? { parts: [] });

  return (
    <DockFrame {...frame}>
      <DockHeader id="ai" title={t("AI 助手")} onClose={close}>
        {mediaId && messages.length > 0 && <IconButton icon={SquarePen} label={t("新對話\n清掉這一串，從頭開始")} iconSize={15} onClick={() => useChat.getState().clear(mediaId)} data-testid="ai-new" />}
      </DockHeader>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={list} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-3 py-3" data-testid="ai-list">
          {!mediaId ? (
            <p className="px-1 pt-6 text-center text-[13px] leading-relaxed text-fg/55">{t("先開一個錄音，就能跟 AI 聊這一集、請它動手剪。")}</p>
          ) : !ready ? (
            <div className="px-1 pt-6 text-center">
              <p className="text-[13px] leading-relaxed text-fg/65">{t("還沒接上 AI。接上你自己的 Claude、ChatGPT 或 Gemini 就能開始。")}</p>
              <Button variant="accent" className="mt-3" onClick={() => useUi.getState().setAiMenu(true)} data-testid="ai-connect">
                {t("接上 AI")}
              </Button>
            </div>
          ) : !messages.length ? (
            <div className="px-1 pt-2" data-testid="ai-empty">
              <p className="text-[13px] font-medium text-fg/85">{t("問這一集，或請它動手剪")}</p>
              <p className="mt-1 text-xs leading-relaxed text-fg/55">{hasText ? t("它看得到逐字稿和章節。它做的每個修改都能復原。") : t("這個錄音還沒有逐字稿，AI 看不到內容；先轉出逐字稿。")}</p>
              <ul className="mt-3 border-t border-fg/8">
                {STARTERS.map((s) => (
                  <li key={s.label} className="border-b border-fg/8">
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-1 py-2 text-left text-[13px] text-fg/70 hover:bg-fg/5 hover:text-fg"
                      onClick={() => fill(t(s.say))}
                    >
                      <Icon icon={s.icon} size={14} className="shrink-0 text-fg/50" />
                      {t(s.label)}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <ol className="space-y-4">
              {messages.map((m, i) => (
                <Fragment key={m.id}>
                  {changed.has(m.id) && <Handoff h={changed.get(m.id)!} />}
                  {m.role === "user" ? (
                    <li className="flex justify-end" data-testid="ai-user">
                      <Asked text={textOf(m)} />
                    </li>
                  ) : (
                    <Reply m={m} live={busy && running?.msgId === m.id} startedAt={running?.startedAt ?? 0} mediaId={mediaId} onRetry={i === messages.length - 1 && !busy && lastAsk(i) ? () => send(lastAsk(i)) : undefined} />
                  )}
                </Fragment>
              ))}
              {next && <Handoff h={next} pending />}
            </ol>
          )}
        </div>
        {away && (
          <button type="button" onClick={toEnd} title={t("回到最新的")} aria-label={t("回到最新的")} className="absolute bottom-2 left-1/2 grid h-7 w-7 -translate-x-1/2 place-items-center rounded-full border border-fg/15 bg-elevated text-fg/70 shadow-e2 hover:text-fg">
            <Icon icon={ArrowDown} size={14} />
          </button>
        )}
      </div>
      {mediaId && (
        <div className="shrink-0 px-3 pb-3 pt-1">
          {queue.length > 0 && (
            <ul className="mb-1.5 space-y-1" data-testid="ai-queue">
              {queue.map((q, i) => (
                <li key={`${i}-${q}`} className="flex items-center gap-1 rounded bg-fg/5 py-1 pl-2 pr-1 text-xs text-fg/65">
                  <span className="shrink-0 text-fg/45">{t("排著")}</span>
                  <span className="min-w-0 flex-1 truncate">{splitQuotes(q).ask}</span>
                  <IconButton icon={X} label={t("不送這一句")} iconSize={13} box="w-5 h-5" onClick={() => useChat.getState().unqueue(mediaId, i)} />
                </li>
              ))}
            </ul>
          )}
          {busy && <HearAsk />}
          <div className="rounded-lg border border-fg/12 bg-fg/[0.03] focus-within:border-fg/30">
            {quotes.length > 0 && (
              <ul className="space-y-1 px-2 pt-2" data-testid="ai-quotes">
                {quotes.map((q, i) => (
                  <li key={`${q.from}-${q.to}-${i}`} className="flex items-start gap-1 rounded bg-fg/6 py-1 pl-2 pr-1 text-xs leading-snug text-fg/65" title={q.text}>
                    <span className="mr-1 shrink-0 tabular-nums text-fg/45">{t(q.at)}</span>
                    <span className="line-clamp-2 min-w-0 flex-1 break-words">{q.text}</span>
                    <IconButton icon={X} label={q.reply ? t("不回覆這一則") : t("不引用這段")} iconSize={13} box="w-5 h-5" onClick={() => useChat.getState().unquote(mediaId, i)} />
                  </li>
                ))}
              </ul>
            )}
            <textarea
              ref={box}
              value={draft}
              rows={1}
              disabled={!ready}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              placeholder={ready ? (busy ? t("可以先打下一句，Enter 排著") : t("問這一集，或請它動手剪")) : t("先接上 AI")}
              aria-label={t("跟 AI 說的話")}
              className="block max-h-[200px] w-full resize-none bg-transparent px-3 pb-1 pt-2.5 text-[13px] leading-relaxed text-fg outline-none placeholder:text-fg/35 disabled:cursor-not-allowed"
              data-testid="ai-input"
            />
            <div className="flex items-center gap-1 px-1.5 pb-1.5">
              <AiPicker />
              <Commands disabled={!ready} onPick={fill} />
              <span className="flex-1" />
              {busy && (
                <button type="button" onClick={() => useChat.getState().stop()} title={t("停止")} aria-label={t("停止")} className="grid h-7 w-7 place-items-center rounded-full bg-fg/12 text-fg hover:bg-fg/20" data-testid="ai-stop">
                  <Icon icon={Square} size={11} className="fill-current" />
                </button>
              )}
              {(!busy || draft.trim()) && (
                <button
                  type="button"
                  onClick={() => send()}
                  aria-disabled={!ready || (!draft.trim() && !queue.length)}
                  title={`${busy ? t("排在後面送出") : t("送出")}\n${t("Enter 送出\nShift+Enter 換行")}`}
                  aria-label={busy ? t("排在後面送出") : t("送出")}
                  className="grid h-7 w-7 place-items-center rounded-full bg-fg text-app transition-opacity hover:opacity-85 aria-disabled:cursor-default aria-disabled:opacity-25"
                  data-testid="ai-send"
                >
                  <Icon icon={ArrowUp} size={15} />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {!mediaId && (
        <div className="flex shrink-0 px-3 pb-3">
          <AiPicker />
        </div>
      )}
    </DockFrame>
  );
}

/** 使用者說的話；引用的逐字稿畫在上面。 */
function Asked({ text }: { text: string }) {
  const t = useT();
  const { quotes, ask } = useMemo(() => splitQuotes(text), [text]);
  return (
    <div className="max-w-[88%] space-y-1.5 rounded-lg bg-fg/8 px-3 py-2 text-[13px] leading-relaxed text-fg">
      {quotes.map((q, i) => (
        <blockquote key={i} className="border-l-2 border-fg/25 pl-2 text-xs leading-snug text-fg/60" title={q.text}>
          <span className="tabular-nums text-fg/45">{t(q.at)}</span>
          <span className="line-clamp-3 break-words">{q.text}</span>
        </blockquote>
      ))}
      <p className="whitespace-pre-wrap break-words">{ask}</p>
    </div>
  );
}

/** 一段連在一起的動作：改到剪輯的每一筆都列出來；只是查資料的，回完之後收成一行。 */
function Steps({ steps, live }: { steps: Extract<Part, { kind: "step" }>[]; live: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const looks = steps.filter((s) => !s.edit && !s.outside);
  const fold = !live && looks.length > 1;
  const row = (s: Extract<Part, { kind: "step" }>, i: number) => (
    <li
      key={i}
      title={s.outside ? t("這一步是在剪輯台以外做的，「復原」收不回來") : undefined}
      className={`flex items-start gap-1.5 text-xs leading-relaxed ${(s.edit || s.outside) && s.ok ? "text-fg/80" : "text-fg/50"} ${s.undone ? "line-through decoration-fg/40" : ""}`}
      data-testid={s.outside ? "ai-outside" : s.edit ? "ai-edit" : "ai-look"}
    >
      <Icon icon={!s.ok ? X : s.outside ? Terminal : s.ear ? Ear : s.edit ? Scissors : Check} size={12} className={`mt-[3px] shrink-0 ${!s.ok ? "text-danger" : ""}`} />
      <span className="min-w-0 break-words">{s.label}</span>
    </li>
  );
  return (
    <ul className="space-y-0.5">
      {fold && (
        <li>
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-1 text-xs text-fg/50 hover:text-fg/80">
            <Icon icon={open ? ChevronDown : ChevronRight} size={12} />
            {t("查了 {n} 次資料", { n: looks.length })}
          </button>
        </li>
      )}
      {steps.map((s, i) => (fold && !s.edit && !s.outside && !open ? null : row(s, i)))}
    </ul>
  );
}

function Reply({ m, live, startedAt, mediaId, onRetry }: { m: Msg; live: boolean; startedAt: number; mediaId: string; onRetry?: () => void }) {
  const t = useT();
  const past = useEdits((s) => s.past);
  const undoable = !live && canUndo(m.id, past);
  // 連在一起的動作排成一組，中間夾的文字照原本的順序
  const groups = useMemo(() => {
    const out: ({ kind: "text"; text: string } | Extract<Part, { kind: "pick" | "report" }> | { kind: "steps"; steps: Extract<Part, { kind: "step" }>[] })[] = [];
    for (const p of m.parts) {
      const last = out[out.length - 1];
      if (p.kind === "text") out.push({ kind: "text", text: p.text });
      else if (p.kind === "pick" || p.kind === "report") out.push(p);
      else if (last?.kind === "steps") last.steps.push(p);
      else out.push({ kind: "steps", steps: [p] });
    }
    return out;
  }, [m.parts]);
  const said = textOf(m);
  const reply = useMemo(() => replyTo(m), [m]);
  return (
    <li className="group space-y-2" data-testid="ai-reply">
      {groups.map((g, i) => (g.kind === "text" ? <Rich key={i} text={g.text} /> : g.kind === "pick" ? <PickList key={i} part={g} mediaId={mediaId} msgId={m.id} /> : g.kind === "report" ? <ReportCard key={g.id} part={g} mediaId={mediaId} msgId={m.id} /> : <Steps key={i} steps={g.steps} live={live} />))}
      {live && <Thinking since={startedAt} quiet={m.parts[m.parts.length - 1]?.kind === "text"} />}
      {m.error && (
        <p className="text-xs leading-relaxed text-danger" data-testid="ai-error">
          {m.error}
        </p>
      )}
      {!live && (
        <div className="flex min-h-6 items-center gap-1 text-[11px] text-fg/40">
          <span className="truncate">{[m.stopped ? t("已停止") : null, m.ms ? t("{n} 秒", { n: Math.max(1, Math.round(m.ms / 1000)) }) : null].filter(Boolean).join(" · ")}</span>
          <span className="flex-1" />
          {undoable && (
            <button type="button" onClick={() => useChat.getState().undo(mediaId, m.id)} title={t("把這一則做的修改全部復原")} className="flex h-6 items-center gap-1 rounded px-1.5 text-xs text-fg/70 hover:bg-fg/10 hover:text-fg" data-testid="ai-undo">
              <Icon icon={Undo2} size={12} />
              {t("復原")}
            </button>
          )}
          {onRetry && (m.error || m.stopped) && <IconButton icon={RotateCcw} label={t("再問一次")} iconSize={13} box="w-6 h-6" onClick={onRetry} data-testid="ai-retry" />}
          {reply && <IconButton icon={ReplyIcon} label={t("回覆這一則")} iconSize={14} box="w-6 h-6" onClick={() => useChat.getState().quote(mediaId, reply)} data-testid="ai-reply-to" />}
          {said && <IconButton icon={Copy} label={t("複製")} iconSize={13} box="w-6 h-6" onClick={() => void copyToClipboard(said)} />}
        </div>
      )}
    </li>
  );
}

/** 輸入框下面的「常用指令」：按了列出來，選一個放進輸入框。 */
function Commands({ disabled, onPick }: { disabled: boolean; onPick: (say: string) => void }) {
  const t = useT();
  const [at, setAt] = useState<DOMRect | null>(null);
  const close = useCallback(() => setAt(null), []);
  return (
    <>
      <IconButton
        icon={Zap}
        label={t("常用指令")}
        iconSize={14}
        active={!!at}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={!!at}
        onClick={(e) => setAt(at ? null : e.currentTarget.getBoundingClientRect())}
        data-testid="ai-commands"
      />
      {at && (
        <Popover anchor={at} label={t("常用指令")} onClose={close}>
          <ul className="min-w-40 p-1" data-testid="ai-commands-menu">
            {STARTERS.map((s) => (
              <li key={s.label}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] text-fg/80 hover:bg-fg/10 hover:text-fg"
                  onClick={() => {
                    close();
                    onPick(t(s.say));
                  }}
                >
                  <Icon icon={s.icon} size={14} className="shrink-0 text-fg/50" />
                  {t(s.label)}
                </button>
              </li>
            ))}
          </ul>
        </Popover>
      )}
    </>
  );
}

/** 換了 AI 的小提示：從誰換到誰。pending＝選好了、下一句才開始。 */
function Handoff({ h, pending = false }: { h: Handover; pending?: boolean }) {
  const t = useT();
  const side = (x: Handover["from"]) => (
    <span className="flex min-w-0 items-center gap-1">
      {brandOf(x.ai) && <BrandIcon id={brandOf(x.ai)!} size={11} tint className="shrink-0" />}
      <span className="truncate">{x.by}</span>
    </span>
  );
  return (
    <li
      className={`flex items-center gap-2 text-[11px] ${pending ? "text-fg/55" : "text-fg/40"}`}
      title={pending ? t("下一句開始換它回答，前面的對話會交給它") : t("從這裡換了 AI，前面的對話已經交給它")}
      data-testid="ai-handoff"
    >
      <span className="h-px min-w-3 flex-1 bg-fg/10" aria-hidden />
      {side(h.from)}
      <Icon icon={ArrowRight} size={11} className="shrink-0" />
      {side(h.to)}
      <span className="h-px min-w-3 flex-1 bg-fg/10" aria-hidden />
    </li>
  );
}

/** 還在回：文字已經在跑就只留一個小轉圈，還沒有字的時候講已經等了多久。 */
function Thinking({ since, quiet }: { since: number; quiet: boolean }) {
  const t = useT();
  const doing = useChat((s) => s.doing);
  const asking = useHear((s) => !!s.asking);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  // 在等他按「可以／不要」，不是在想
  if (asking) return null;
  return (
    <p className="flex items-center gap-1.5 text-xs text-fg/50" data-testid="ai-thinking">
      <Spinner size={12} />
      {doing ?? (!quiet && t("想一下… {n} 秒", { n: Math.max(0, Math.round((now - since) / 1000)) }))}
    </p>
  );
}

/** AI 想聽聲音、這一家還沒說過可以：問一次。沒按之前什麼都不會傳。 */
function HearAsk() {
  const t = useT();
  const backend = useHear((s) => s.asking);
  const { answer } = useHear.getState();
  if (!backend) return null;
  return (
    <div className="mb-1.5 rounded-lg border border-fg/12 bg-fg/[0.03] p-2.5" role="group" aria-label={t("AI 想聽聲音")} data-testid="ai-hear-ask">
      <p className="flex items-start gap-1.5 text-xs leading-relaxed text-fg/80">
        <Icon icon={Ear} size={13} className="mt-[3px] shrink-0" />
        <span>{t("要把這一段剪好的聲音傳給 {ai} 聽嗎？只傳這一段，不傳整集。", { ai: t(aiName(backend)) })}</span>
      </p>
      <div className="mt-2 flex justify-end gap-1.5">
        <Button variant="secondary" onClick={() => answer(false)} data-testid="ai-hear-no">
          {t("不要")}
        </Button>
        <Button variant="accent" onClick={() => answer(true)} title={t("之後這一家就不再問。要關掉：按下面 AI 的名字")} data-testid="ai-hear-yes">
          {t("可以")}
        </Button>
      </div>
    </div>
  );
}

/** 輸入框下面那一顆：現在跟誰講話。按了選哪一家、哪個模型、推理強度；換了之後下一句就是跟新的那一個講，前文會交給它。 */
function AiPicker() {
  const t = useT();
  const backend = useSettings((x) => x.s.agent_backend || "claude");
  const s = useSettings((x) => x.s);
  const live = useSettings((x) => x.models[backend]);
  const state = useSettings((x) => aiState(backend, x));
  const open = useUi((x) => x.aiMenu);
  const setOpen = useUi((x) => x.setAiMenu);
  const chip = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number; width: number } | null>(null);
  const save = useSettings((x) => x.save);
  const wide = !!s.ai_open_tools;
  const wideTip = `${t("關（預設）：AI 只看得到逐字稿、只能動剪輯。")}\n${t("開：Claude 還能執行指令、讀寫檔案、用你在 Claude Code 接的連接器。照你 Claude Code 的允許清單直接做，不會再問你；這些事「復原」收不回來。每一句也會慢很多。")}\n${t("只管 Claude，ChatGPT、Gemini 不受影響。")}`;
  const { model, effort } = choiceOf(backend, s, live);
  const ears = !!hearerOf(backend);
  const hearOk = useHear((x) => !!x.ok[backend]);
  const hearTip = `${t("開：你請它聽的時候，直接把那一段剪好的聲音傳給它。")}\n${t("關：每次要傳之前先問你。")}\n${t("只傳那一段，不傳整集。")}`;
  const picked = aiLabel(t(aiName(backend)), isApiBackend(backend) ? null : model?.name, effort ? t(EFFORT_LABEL[effort] ?? effort) : null);

  useLayoutEffect(() => {
    if (!open) return setAt(null);
    const place = () => {
      const r = chip.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(416, window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      // 上面放得下就往上開（輸入框在最下面），放不下才往下
      setAt(r.top > 360 ? { left, bottom: window.innerHeight - r.top + 6, width } : { left, top: r.bottom + 6, width });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target as Node;
      if (!menu.current?.contains(el) && !chip.current?.contains(el)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen]);

  return (
    <>
      <button
        ref={chip}
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`${t("選 AI")}\n${t("換了之後下一句就是跟新的那一個講，前面聊的會交給它")}${byRounds(backend) ? `\n${t("ChatGPT、Gemini 的回答是整段出現，不會一個字一個字跑")}` : ""}${wide && backend === "claude" ? `\n${t("Claude 現在可以用這台電腦上的工具")}` : ""}`}
        className={`flex h-7 min-w-0 items-center gap-1.5 rounded px-1.5 text-xs transition-colors ${open ? "bg-fg/10 text-fg" : "text-fg/65 hover:bg-fg/10 hover:text-fg"}`}
        data-testid="ai-picker"
      >
        {brandOf(backend) ? <BrandIcon id={brandOf(backend)!} size={14} tint className="shrink-0" /> : <Icon icon={Bot} size={14} className="shrink-0" />}
        <span className="min-w-0 truncate">{picked}</span>
        {wide && backend === "claude" && <Icon icon={LockOpen} size={12} className="shrink-0 text-warning" />}
        {state !== "ready" && state !== "checking" && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-hidden />}
        <Icon icon={ChevronDown} size={12} className="shrink-0 text-fg/45" />
      </button>
      {open &&
        at &&
        createPortal(
          <div ref={menu} role="dialog" aria-label={t("選 AI")} style={at} className="fixed z-50 max-h-[80vh] overflow-y-auto rounded-md border border-fg/10 bg-elevated shadow-e3" data-testid="ai-picker-menu">
            <AiBackendSettings />
            {/* 聽得到聲音的模型才有 */}
            {ears && (
              <div className="flex items-center gap-2 border-t border-fg/8 px-3 py-2" title={hearTip} data-testid="ai-hear">
                <Icon icon={Ear} size={14} className="shrink-0 text-fg/50" />
                <span className="min-w-0 flex-1 text-xs text-fg/75">{t("讓 {ai} 聽聲音片段", { ai: t(aiName(backend)) })}</span>
                <Switch label={t("讓 {ai} 聽聲音片段", { ai: t(aiName(backend)) })} on={hearOk} onChange={(on) => useHear.getState().allow(backend, on)} title={hearTip} />
              </div>
            )}
            {/* 這個開關只管 Claude，選別家的時候不出現 */}
            {backend === "claude" && (
              <div className="flex items-center gap-2 border-t border-fg/8 px-3 py-2" title={wideTip} data-testid="ai-open-tools">
                <Icon icon={wide ? LockOpen : Lock} size={14} className={`shrink-0 ${wide ? "text-warning" : "text-fg/50"}`} />
                <span className="min-w-0 flex-1 text-xs text-fg/75">{t("讓 Claude 用這台電腦上的工具")}</span>
                <Switch label={t("讓 Claude 用這台電腦上的工具")} on={wide} onChange={(on) => void save({ ai_open_tools: on })} title={wideTip} />
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
