// 最後更新：2027-01-02 06:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：示範到一半離開練習場：停下來，不復原別的專案的修改
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, GraduationCap, X } from "lucide-react";
import { useT } from "../i18n";
import { useCommandTick } from "../commands/registry";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useUi } from "../store/ui";
import { Button, IconButton, Spinner } from "../ui/index";
import Icon from "../ui/Icon";
import { usePractice } from "./flag";
import { lessonOf, lessonsOf, PRACTICE_ICON, type Base, type Lesson, type Step } from "./lessons";
import { placeCard, type Box, type Spot } from "./place";
import { leavePractice } from "./practice";
import { ack, useGuide, type Road } from "./progress";
import { endGuide, finishLesson, go, skip, start } from "./run";
import { show, wait } from "./show";
import { el } from "./where";

const TICK_MS = 120;
/** 做到了，打勾停一下再往下。 */
const CHEER_MS = 650;
/** 示範完讓他看清楚，再退回去。 */
const LOOK_MS = 1300;

/** 按了不搶焦點：接著按空白鍵、L 才會是剪輯台收到，不是這顆按鈕。 */
const keepFocus = (e: MouseEvent) => e.preventDefault();

const boxOf = (x: Element | Box | null | undefined): Box | null => {
  if (!x) return null;
  const r = x instanceof Element ? x.getBoundingClientRect() : x;
  return r.width > 0 && r.height > 0 ? { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } : null;
};
const same = (a: Box | null, b: Box | null) => a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height);

/** 浮著的 AI 視窗蓋住它了嗎（接 AI 那一課要按的就在裡面，不算）。 */
function covered(b: Box | null): boolean {
  const r = boxOf(el('[data-panel="ai"][data-place="float"]'));
  if (!b || !r || useGuide.getState().lesson === "ai") return false;
  return b.left < r.left + r.width && b.left + b.width > r.left && b.top < r.top + r.height && b.top + b.height > r.top;
}

/** ⟦ ⟧ 裡的字畫成按鍵。 */
function Keys({ text }: { text: string }) {
  // 鍵後面的標點跟著鍵，不會自己掉到下一行
  return text.split(/(⟦[^⟧]*⟧[，。、：]?)/).map((x, i) =>
    i % 2 ? (
      <span key={i} className="whitespace-nowrap">
        <kbd>{x.slice(1, x.indexOf("⟧"))}</kbd>
        {x.slice(x.indexOf("⟧") + 1)}
      </span>
    ) : (
      <Fragment key={i}>{x}</Fragment>
    ),
  );
}

interface View {
  key: string;
  step: Step;
  index: number;
  of: number;
  at: Box | null;
  also: Box | null;
  by: Box | null;
  busy: { title?: string; text: string; pct: number | null } | null;
  /** 別的視窗開著，先讓開。 */
  away: boolean;
  modal: boolean;
}

/** 每隔一下看一次：做到了沒、要亮的東西在哪。東西會重畫、會被拖走，所以用看的，不用等通知。 */
function useLesson(lesson: Lesson | undefined, on: boolean) {
  const run = useGuide((s) => s.run);
  const [view, setView] = useState<View | null>(null);
  const [cheer, setCheer] = useState<string | null>(null);
  const showing = useRef(false);
  const bases = useRef(new Map<string, Base>());
  const now = useRef<Base | null>(null);

  useEffect(() => {
    bases.current.clear();
    setView(null);
    setCheer(null);
    if (!lesson || !on) return;
    let current = "";
    let resting = 0;
    let aside = false;
    const tick = () => {
      if (showing.current || Date.now() < resting) return;
      const { acks, step: at, patch } = useGuide.getState();
      const steps = lesson.steps();
      const blank = (): Base => ({ top: useEdits.getState().past[useEdits.getState().past.length - 1], note: undefined });
      const over = (s: Step) => acks.includes(s.id) || s.done(bases.current.get(s.id) ?? blank());
      const i = lesson.live ? steps.findIndex((s) => !over(s)) : at;
      const step = steps[i];
      if (!step) return void finishLesson("done");
      if (step.id !== current) {
        current = step.id;
        const base = blank();
        bases.current.set(step.id, base);
        base.note = step.enter?.();
        now.current = base;
        aside = false;
      } else if (!lesson.live && step.done(bases.current.get(step.id)!)) {
        setCheer(step.id);
        resting = Date.now() + CHEER_MS;
        setTimeout(() => {
          setCheer(null);
          // 停的這一下他可能自己換課了
          if (useGuide.getState().run !== run) return;
          if (i + 1 < steps.length) patch({ step: i + 1 });
          else void finishLesson("done");
        }, CHEER_MS);
        return;
      }
      const target = step.at();
      const near = step.by?.() ?? target;
      // AI 視窗浮著、剛好蓋住要按的東西：收起來一次。之後他自己再打開就不管
      if (target && !aside) {
        aside = true;
        if (covered(boxOf(target))) useUi.getState().setAiOpen(false);
      }
      const open = [...document.querySelectorAll<HTMLElement>("[role=dialog][aria-modal=true]")].pop();
      const inside = !!open && [target, near].some((x) => x instanceof Element && open.contains(x));
      const next: View = {
        key: step.id,
        step,
        index: i,
        of: steps.length,
        at: boxOf(target),
        also: boxOf(step.also?.()),
        by: boxOf(near),
        busy: step.busy?.() ?? null,
        away: !!open && !inside,
        modal: inside,
      };
      setView((v) =>
        v && v.key === next.key && v.step.title === step.title && v.step.text === step.text && same(v.at, next.at) && same(v.also, next.also) && same(v.by, next.by) && v.busy?.text === next.busy?.text && v.busy?.pct === next.busy?.pct && v.away === next.away && v.modal === next.modal
          ? v
          : next,
      );
    };
    tick();
    const timer = setInterval(tick, TICK_MS);
    return () => clearInterval(timer);
  }, [lesson, on, run]);

  const demo = useCallback(async (step: Step) => {
    if (showing.current || !step.demo) return;
    showing.current = true;
    const edits = () => useEdits.getState();
    const top = edits().past.length;
    try {
      const over = await show(async () => {
        await step.demo!();
        await wait(LOOK_MS);
      });
      // 中途離開了：手上已經是別的專案，不能照復原清單退
      if (!over) return;
      if (step.back) step.back();
      else for (let i = 0; edits().past.length > top && i < 5; i++) edits().undo();
      if (now.current) now.current.note = step.enter?.();
    } finally {
      showing.current = false;
    }
  }, []);
  return { view, cheer, demo };
}

/** 新手教學整套。沒在教的時候什麼都不畫。 */
export default function Guide() {
  useCommandTick();
  const { screen, road, folded } = useGuide();
  const key = useGuide((s) => s.lesson);
  const lesson = lessonOf(key);
  const practice = usePractice((s) => s.on);
  const { view, cheer, demo } = useLesson(screen ? undefined : lesson, !folded);

  return createPortal(
    <div className="guide" onContextMenu={(e) => e.preventDefault()}>
      {screen === "welcome" && <Welcome />}
      {screen === "first-end" && <End road="first" />}
      {screen === "practice-end" && <End road="practice" />}
      {screen === "where" && <Where />}
      {road && lesson && !screen && <Pill road={road} lesson={lesson} practice={practice} />}
      {view && !view.away && !folded && !screen && lesson && <Point view={view} lesson={lesson} cheer={cheer === view.key} onDemo={demo} />}
    </div>,
    document.body,
  );
}

// ---- 亮框和說明卡 ----

function Point({ view, lesson, cheer, onDemo }: { view: View; lesson: Lesson; cheer: boolean; onDemo: (s: Step) => Promise<void> }) {
  const t = useT();
  const [demoing, setDemoing] = useState(false);
  const { step, at, also, by, busy } = view;
  const last = view.index === view.of - 1;
  const head = busy ? <Spinner size={16} /> : <Icon icon={cheer ? Check : lesson.icon} size={17} className={cheer ? "text-success" : lesson.id === "ai" ? "text-ai" : ""} />;
  return (
    <>
      {at && !busy && !view.modal && lesson.road === "first" && !step.extra && <div className="guide-hole" style={at} />}
      {at && !busy && !cheer && !demoing && <div className="point-ring" data-point-ring style={{ left: at.left - 4, top: at.top - 4, width: at.width + 8, height: at.height + 8 }} />}
      {also && !busy && !cheer && !demoing && <div className="point-ring" data-point-ring style={{ left: also.left - 4, top: also.top - 4, width: also.width + 8, height: also.height + 8 }} />}
      <Card at={by} want={step.side ?? "bottom"} id="guide-card" step={step.id}>
        <IconButton icon={X} label={t("先收起來")} iconSize={14} box="h-6 w-6" className="absolute right-2 top-2" onMouseDown={keepFocus} onClick={() => useGuide.getState().patch({ folded: true })} data-testid="guide-fold" />
        <p className="guide-title">
          {head}
          <span>
            <Keys text={busy?.title ?? step.title} />
          </span>
        </p>
        {(busy?.text ?? step.text) && (
          <p className="guide-text">
            <Keys text={busy?.text ?? step.text!} />
          </p>
        )}
        {busy?.pct != null && (
          <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-fg/15">
            <div className="h-full rounded-full bg-fg/80 transition-[width]" style={{ width: `${Math.max(2, Math.min(100, busy.pct))}%` }} />
          </div>
        )}
        {!busy && !cheer && (
          <div className="mt-3 flex items-center gap-1.5">
            <span className="mr-auto flex gap-1" aria-hidden>
              {view.of > 1 && Array.from({ length: view.of }, (_, i) => <i key={i} className={`guide-dot ${i === view.index ? "now" : i < view.index ? "ok" : ""}`} />)}
            </span>
            {step.extra === "practice" && (
              <Button variant="ghost" onMouseDown={keepFocus} onClick={() => void start("practice")} data-testid="guide-practice">
                {t("先去練習場")}
              </Button>
            )}
            {step.extra === "practice" && (
              <Button onMouseDown={keepFocus} onClick={() => useGuide.getState().patch({ folded: true })} data-testid="guide-edit">
                {t("我先慢慢剪")}
              </Button>
            )}
            {!step.next && !step.extra && (
              <Button variant="ghost" onMouseDown={keepFocus} disabled={demoing} onClick={() => skip(step, last)} data-testid="guide-skip">
                {step.skip ? t("跳過這一步") : t("跳過")}
              </Button>
            )}
            {step.demo && (
              <Button
                onMouseDown={keepFocus}
                loading={demoing}
                onClick={() => {
                  setDemoing(true);
                  void onDemo(step).finally(() => setDemoing(false));
                }}
                data-testid="guide-demo"
              >
                {t("幫我示範")}
              </Button>
            )}
            {step.next && (
              <Button className="guide-go" onMouseDown={keepFocus} onClick={() => (lesson.live ? ack(step.id) : last ? void finishLesson("done") : useGuide.getState().patch({ step: view.index + 1 }))} data-testid="guide-next">
                {step.next}
              </Button>
            )}
          </div>
        )}
      </Card>
    </>
  );
}

/** 靠在亮起來的東西旁邊；找不到那個東西就靠著上面的膠囊。 */
function Card({ at, want, id, step, children }: { at: Box | null; want: "top" | "bottom" | "left" | "right"; id: string; step?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  useLayoutEffect(() => {
    const me = ref.current;
    if (!me) return;
    const lay = () => {
      const size = { width: me.offsetWidth, height: me.offsetHeight };
      const view = { width: window.innerWidth, height: window.innerHeight };
      const next = placeCard(at ?? { left: view.width / 2, top: 30, width: 1, height: 1 }, size, view, at ? want : "bottom");
      setSpot((s) => (s && s.left === next.left && s.top === next.top && s.side === next.side && s.arrow === next.arrow ? s : next));
    };
    lay();
    const o = new ResizeObserver(lay);
    o.observe(me);
    window.addEventListener("resize", lay);
    return () => {
      o.disconnect();
      window.removeEventListener("resize", lay);
    };
  }, [at, want]);
  const tall = spot?.side === "left" || spot?.side === "right";
  return (
    <div ref={ref} role="status" className="guide-card" data-testid={id} data-step={step} style={spot ? { left: spot.left, top: spot.top } : { visibility: "hidden", left: 0, top: 0 }}>
      {at && spot && <span aria-hidden className="guide-arrow" data-side={spot.side} style={tall ? { top: spot.arrow } : { left: spot.arrow }} />}
      {children}
    </div>
  );
}

// ---- 上面的膠囊和清單 ----

function Pill({ road, lesson, practice }: { road: Road; lesson: Lesson; practice: boolean }) {
  const t = useT();
  const { marks, folded } = useGuide();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const list = lessonsOf(road);
  useEffect(() => setOpen(false), [lesson.id, folded]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [open]);
  const row = (l: Lesson) => (
    <button key={l.id} type="button" className={`guide-item ${l.id === lesson.id ? "now" : ""}`} onMouseDown={keepFocus} onClick={() => void go(l.id)} data-lesson={l.id}>
      <Icon icon={l.icon} size={16} />
      <span className="flex-1 truncate">{l.name()}</span>
      {marks[l.id] === "done" && <Icon icon={Check} size={14} className="text-success" />}
    </button>
  );
  return (
    <div ref={box}>
      <div className="guide-pill" data-testid="guide-pill" data-road={road}>
        <button type="button" onMouseDown={keepFocus} aria-expanded={open} onClick={() => (folded ? useGuide.getState().patch({ folded: false }) : setOpen(!open))} data-testid="guide-pill-open">
          <span className="flex items-center gap-1" aria-hidden>
            {list.map((l) => (
              <i key={l.id} className={`guide-dot ${l.id === lesson.id ? "now" : marks[l.id] === "done" ? "ok" : marks[l.id] === "skip" ? "skip" : ""}`} />
            ))}
          </span>
          {folded ? t("接著做：{name}", { name: lesson.name() }) : lesson.name()}
        </button>
        {practice && (
          <button type="button" className="guide-leave" onMouseDown={keepFocus} onClick={() => void endGuide()} data-testid="guide-leave">
            {t("離開練習場")}
          </button>
        )}
      </div>
      {open && (
        <div className="guide-list" data-testid="guide-list">
          <p>{t("帶我做第一集")}</p>
          {lessonsOf("first").map(row)}
          <p>{t("練習場")}</p>
          {lessonsOf("practice").map(row)}
          <button type="button" className="guide-end" onMouseDown={keepFocus} onClick={() => void endGuide(true)} data-testid="guide-end">
            {t("結束教學")}
          </button>
        </div>
      )}
    </div>
  );
}

// ---- 整張的畫面 ----

function Sheet({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div className="guide-back" data-testid={id}>
      <div role="dialog" aria-modal="true" className="guide-sheet">
        {children}
      </div>
    </div>
  );
}

function Welcome() {
  const t = useT();
  const has = useProject((s) => !!s.activeMediaId);
  const had = useRef(has);
  // 沒選就直接把錄音拖進來了：不要蓋在上面，從這裡接著帶
  useEffect(() => {
    if (has && !had.current) void start("first");
  }, [has]);
  const way = (road: Road, title: string, text: string) => (
    <button type="button" className={`guide-way ${road === "first" ? "main" : ""}`} onClick={() => void start(road)} data-testid={`guide-start-${road}`}>
      <b>{title}</b>
      <span>{text}</span>
      <em aria-hidden>
        {lessonsOf(road).map((l) => (
          <Icon key={l.id} icon={l.icon} size={17} />
        ))}
      </em>
    </button>
  );
  return (
    <Sheet id="guide-welcome">
      <h2>{t("第一次剪？邊做邊學")}</h2>
      <div className="mt-5 flex gap-3">
        {way("first", t("帶我做第一集"), t("用你自己的錄音，一步一步剪到可以上架。"))}
        {way("practice", t("練習場"), t("一小段聲音，練快捷鍵和手感，剪壞沒關係。"))}
      </div>
      <Button variant="ghost" className="mx-auto mt-5" onClick={() => void endGuide(true)} data-testid="guide-later">
        {t("先自己看看")}
      </Button>
    </Sheet>
  );
}

function End({ road }: { road: Road }) {
  const t = useT();
  const has = useProject((s) => !!s.activeMediaId);
  const close = () => useGuide.getState().patch({ screen: null });
  return (
    <Sheet id="guide-finish">
      <Icon icon={Check} size={30} className="mx-auto mb-2 text-success" />
      <h2>{road === "first" ? t("第一集剪好了") : t("練完了")}</h2>
      <div className="mt-5 flex justify-center gap-2">
        {road === "first" ? (
          <>
            <Button size="md" variant="ghost" icon={PRACTICE_ICON} onClick={() => void start("practice")}>
              {t("去練習場練手感")}
            </Button>
            <Button size="md" className="guide-go" onClick={close} data-testid="guide-close">
              {t("完成")}
            </Button>
          </>
        ) : (
          <>
            <Button size="md" variant="ghost" onClick={() => void endGuide()} data-testid="guide-close">
              {t("完成")}
            </Button>
            <Button size="md" className="guide-go" onClick={() => void leavePractice().then(() => start("first"))} data-testid="guide-to-first">
              {has ? t("剪自己的錄音") : t("帶我做第一集")}
            </Button>
          </>
        )}
      </div>
    </Sheet>
  );
}

/** 告訴他之後去哪裡再打開，幾秒後自己不見。 */
function Where() {
  const t = useT();
  const [at] = useState(() => boxOf(el("[data-testid=menubar]")));
  useEffect(() => {
    const timer = setTimeout(() => useGuide.getState().patch({ screen: null }), 7000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Card at={at} want="bottom" id="guide-where">
      <IconButton icon={X} label={t("關閉")} iconSize={14} box="h-6 w-6" className="absolute right-2 top-2" onClick={() => useGuide.getState().patch({ screen: null })} />
      <p className="guide-title">
        <Icon icon={GraduationCap} size={17} />
        <span>{t("想學再回來")}</span>
      </p>
      <p className="guide-text">{t("☰ → 說明 →「新手教學」")}</p>
    </Card>
  );
}

