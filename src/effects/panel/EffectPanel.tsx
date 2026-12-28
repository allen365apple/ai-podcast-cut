// 最後更新：2026-12-28 20:15（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：效果群組預設收著、欄位一次只攤開一個；連著拉算一筆復原；效果範圍跟選取不同時提示
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, MousePointerClick, Pause, Play, X } from "lucide-react";
import { effectLabel, type AudioEffect } from "../../analysis/effects";
import type { CutRange } from "../../analysis/cuts";
import { needsSelection } from "../../commands/guards";
import { useCommandTick } from "../../commands/registry";
import { useT } from "../../i18n";
import { NumberBox } from "../../sound/panel/controls";
import { useEdits } from "../../store/edits";
import { useSoundPanel } from "../../store/soundPanel";
import { useTranscript } from "../../store/transcript";
import { formatMs } from "../../time";
import { toast } from "../../ui";
import { Button, Icon, IconButton, Select, Slider, Spinner, Switch } from "../../ui/index";
import { allEffectSpecs, applyEffect, buildFor, effectContext, effectSpec, enabledFor, fxKind, longest, rangesFor } from "../registry";
import { resolveValues, type EffectContext, type EffectPreset, type EffectSpec, type ParamSpec, type ParamValue, type ParamValues } from "../spec";
import { useEffectForm } from "../useEffectForm";

/** 音量是「再加多少」，沒有開或關：獨立一區放最上面。「拉滿」是它旁邊的一顆按鈕。 */
const VOLUME = "effect.gain";
const FILL = "effect.normalize";
/** 剪 Podcast 最常用的直接攤開；其他收在下面兩組。 */
const TOP = ["repair.declick"];
const NONE: never[] = [];
/** 兩組「更多」開著沒、哪個效果的欄位攤開著：切去「聲音」再回來還在原地。 */
let lastMore: Record<string, boolean> = {};
let lastOpen: string | null = null;
/** 每個效果上次用的數值：關掉再開不用重調。 */
const kept = new Map<string, ParamValues>();

/** 動了欄位，停手這麼久才套上去：每套一次後端就要重算播放線那一塊，拉的途中不用一直算。 */
const WRITE_MS = 250;
/** 拉拉桿時兩次寫入隔這麼久以內算同一趟（復原一次回到拉之前）。 */
const STROKE_MS = 800;

const digitsOf = (step = 1) => (String(step).split(".")[1] ?? "").length;
const spotOf = (e: Pick<AudioEffect, "startMs" | "endMs">) => `${e.startMs}-${e.endMs}`;
const touches = (e: AudioEffect, ranges: readonly CutRange[]) => ranges.some((r) => e.startMs < r.endMs && e.endMs > r.startMs);

/** 已經套上的效果 → 欄位的值（下拉選單的值是字串）。 */
function valuesOf(spec: EffectSpec, e: AudioEffect | undefined): Partial<ParamValues> {
  const out: Partial<ParamValues> = {};
  for (const p of spec.params) {
    const v = e?.params?.[p.id];
    if (v != null) out[p.id] = p.kind === "select" ? String(v) : p.kind === "toggle" ? !!v : v;
  }
  return out;
}

/** 拿掉這個效果在這幾段上的那幾筆。 */
function without(list: readonly AudioEffect[], spec: EffectSpec, spots: ReadonlySet<string>): AudioEffect[] {
  const kind = fxKind(spec);
  return list.filter((e) => !(e.kind === kind && spots.has(spotOf(e))));
}

/** 右邊的效果面板：做在選的這一段上。 */
export default function EffectPanel({ mediaId }: { mediaId: string }) {
  const t = useT();
  useCommandTick();
  const local = useTranscript((s) => s.local[mediaId]);
  const transcript = useTranscript((s) => s.byMedia[mediaId]);
  const all = useEdits((s) => s.effects[mediaId] ?? NONE);
  const now = effectContext(mediaId);
  const key = now.ranges.map((r) => `${r.startMs}-${r.endMs}`).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ctx = useMemo(() => now, [mediaId, key, local, transcript, now.durationMs]);
  const picked = needsSelection().ok;
  const [more, setMoreState] = useState(lastMore);
  const setMore = (id: string, open: boolean) => setMoreState((lastMore = { ...lastMore, [id]: open }));
  // 欄位一次只攤開一個效果的，面板才不會越開越長
  const [openId, setOpenState] = useState(lastOpen);
  const setOpen = (id: string | null) => setOpenState((lastOpen = id));

  const specs = allEffectSpecs().filter((s) => s.id !== VOLUME && s.id !== FILL);
  const here = all.filter((e) => touches(e, ctx.ranges));
  const mineOf = (s: EffectSpec) => here.filter((e) => e.kind === fxKind(s));
  const listed = new Set(specs.map(fxKind));
  const groups = [
    { id: "repair", title: t("更多修復"), list: specs.filter((s) => s.group === "repair" && !TOP.includes(s.id)) },
    { id: "effect", title: t("更多效果"), list: specs.filter((s) => s.group === "effect" && !TOP.includes(s.id)) },
  ].filter((g) => g.list.length);

  const total = ctx.ranges.reduce((n, r) => n + r.endMs - r.startMs, 0);
  const item = (spec: EffectSpec) => <Item key={spec.id} spec={spec} mediaId={mediaId} ctx={ctx} mine={mineOf(spec)} open={openId === spec.id} onOpen={(open) => setOpen(open ? spec.id : null)} />;

  return (
    <>
      <div className="flex min-h-7 shrink-0 items-center gap-1.5 px-3 pb-2 text-xs" data-testid="effects-scope">
        {picked ? (
          <>
            <span className="text-fg/65">{t("選的這一段")}</span>
            {ctx.ranges.length > 0 && (
              <span className="mono tabular-nums text-fg/45">
                {ctx.ranges.length === 1 ? `${formatMs(ctx.ranges[0].startMs, { millis: false })} – ${formatMs(ctx.ranges[0].endMs, { millis: false })} · ` : `${t("{n} 段", { n: ctx.ranges.length })} · `}
                {total < 60_000 ? `${(total / 1000).toFixed(1)}s` : formatMs(total, { millis: false })}
              </span>
            )}
          </>
        ) : (
          <span className="flex items-center gap-1.5 text-warning">
            <Icon icon={MousePointerClick} size={14} />
            {t("先在時間軸選一段")}
          </span>
        )}
      </div>
      <div className="min-h-0 overflow-y-auto pb-2">
        <Volume mediaId={mediaId} ctx={ctx} />
        {specs.filter((s) => TOP.includes(s.id)).map(item)}
        {groups.map((g) => {
          const lit = g.list.filter((s) => mineOf(s).length).length;
          // 預設收著，點了才開；裡面有開著的效果看旁邊的數字
          const open = !!more[g.id];
          return (
            <section key={g.id} className="border-t border-fg/10" data-testid={`effects-more-${g.id}`}>
              <button type="button" aria-expanded={open} onClick={() => setMore(g.id, !open)} className="flex h-8 w-full items-center gap-1.5 px-3 text-xs text-fg/55 hover:bg-fg/5 hover:text-fg/85">
                <Icon icon={open ? ChevronDown : ChevronRight} size={14} />
                {g.title}
                {lit > 0 && (
                  <span className="rounded-full bg-accent/20 px-1.5 text-[10px] tabular-nums text-accent" title={t("這一段開著 {n} 個", { n: lit })}>
                    {lit}
                  </span>
                )}
                <span className="ml-auto tabular-nums text-fg/35">{g.list.length}</span>
              </button>
              {open && g.list.map(item)}
            </section>
          );
        })}
        <Applied mediaId={mediaId} list={here.filter((e) => !listed.has(e.kind))} />
        <button type="button" onClick={() => useSoundPanel.getState().show("sound")} className="mt-1 w-full border-t border-fg/10 px-3 py-2 text-left text-[11px] text-fg/45 hover:text-fg/85" data-testid="effects-to-sound">
          {t("整集的降噪、壓縮器、EQ 在「聲音」")}
        </button>
      </div>
    </>
  );
}

/** 說明：名稱 → 什麼時候用 → 它做什麼。 */
function tipOf(spec: EffectSpec, t: ReturnType<typeof useT>): string {
  return [t(spec.simpleLabel ?? spec.title), spec.when ? t(spec.when) : "", t(spec.blurb)].filter(Boolean).join("\n");
}

/** 這一段上其他已經套的東西（靜音、淡入淡出、之前套的降噪…），按 × 拿掉。有開關的效果不列在這裡。 */
function Applied({ mediaId, list }: { mediaId: string; list: AudioEffect[] }) {
  const t = useT();
  if (!list.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 border-t border-fg/10 px-3 py-2" data-testid="effects-applied">
      <span className="mr-1 text-[11px] text-fg/45">{t("其他已套用")}</span>
      {list.map((e) => (
        <span key={e.id} className="flex h-6 items-center gap-0.5 rounded bg-fg/10 pl-2 text-[11px] text-fg/80">
          {effectLabel(e)}
          <IconButton icon={X} label={t("移除「{name}」", { name: effectLabel(e) })} iconSize={12} box="h-6 w-5" onClick={() => useEdits.getState().removeEffect(mediaId, e.id)} />
        </span>
      ))}
    </div>
  );
}

/** 一個欄位：拉桿、下拉、或小開關。 */
function Param({ p, values, onSet }: { p: ParamSpec; values: ParamValues; onSet: (id: string, v: ParamValue) => void }) {
  const t = useT();
  const v = values[p.id];
  const note = p.describe?.(v, values);
  const label = t(p.label);
  const tip = p.hint ? t(p.hint) : label;
  if (p.kind === "slider") {
    const range = [p.min ?? 0, p.max ?? 100, p.step ?? 1] as const;
    return (
      <div title={tip}>
        <div className="flex items-center justify-between">
          <span className="cursor-default select-none truncate text-xs text-fg/65" onDoubleClick={() => onSet(p.id, p.default)}>
            {label}
          </span>
          <NumberBox label={label} value={Number(v)} range={range} digits={digitsOf(p.step)} unit={p.unit} onChange={(n) => onSet(p.id, n)} className="h-[18px] w-[5.25rem]" />
        </div>
        <span className="-mt-0.5 flex [&>span]:w-full">
          <Slider label={label} value={Number(v)} min={range[0]} max={range[1]} step={range[2]} onChange={(n) => onSet(p.id, n)} className="w-full" />
        </span>
        {note && <p className="text-[11px] leading-snug text-fg/45">{t(note)}</p>}
      </div>
    );
  }
  if (p.kind === "select") {
    return (
      <label className="flex items-center justify-between gap-3 text-xs text-fg/65" title={tip}>
        {label}
        <Select value={String(v)} onChange={(e) => onSet(p.id, e.target.value)} className="max-w-[11rem]">
          {(p.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {t(o.label)}
            </option>
          ))}
        </Select>
      </label>
    );
  }
  return (
    <div className="flex items-center gap-2 text-xs text-fg/65" title={tip}>
      <Switch label={label} on={!!v} onChange={(on) => onSet(p.id, on)} />
      {label}
    </div>
  );
}

function Presets({ spec, active, onPick }: { spec: EffectSpec; active: EffectPreset | null; onPick: (p: EffectPreset) => void }) {
  const t = useT();
  if (!spec.presets.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {spec.presets.map((p) => (
        <Button key={p.id} size="sm" variant={active?.id === p.id ? "primary" : "ghost"} onClick={() => onPick(p)} className="!px-2">
          {t(p.short ?? p.label, p.labelParams)}
        </Button>
      ))}
    </div>
  );
}

/** 這一段的音量：拉到要加減多少再按套用（播放馬上聽得到）；「拉滿」一鍵放大到不破音。 */
function Volume({ mediaId, ctx }: { mediaId: string; ctx: EffectContext }) {
  const spec = effectSpec(VOLUME);
  return spec ? <VolumeBody spec={spec} mediaId={mediaId} ctx={ctx} /> : null;
}

function VolumeBody({ spec, mediaId, ctx }: { spec: EffectSpec; mediaId: string; ctx: EffectContext }) {
  const t = useT();
  const ranges = useMemo(() => rangesFor(spec, ctx), [spec, ctx]);
  const f = useEffectForm({ spec, mediaId, ctx, ranges });
  const en = enabledFor(spec)();
  const p = spec.params[0];
  const db = Number(f.values[p.id]);
  const range = [p.min ?? 0, p.max ?? 100, p.step ?? 1] as const;
  const note = p.describe?.(db, f.values);
  const label = t(spec.simpleLabel ?? spec.title);
  const fill = effectSpec(FILL);
  const fillEn = fill ? enabledFor(fill)() : en;

  const apply = async () => {
    // 套完歸零：拉桿是「再加多少」，不歸零看起來像還沒套
    if (await f.apply()) f.reset();
  };
  const fillUp = () => {
    if (!fill) return;
    const v = resolveValues(fill);
    const err = fill.validate?.(v, ctx);
    if (err) return void toast.info(t(err));
    const at = rangesFor(fill, ctx);
    if (at.length) void applyEffect(buildFor(fill, v, at, ctx), mediaId);
  };

  return (
    <section className="space-y-1.5 border-t border-fg/10 px-3 pb-3 pt-1.5" data-testid={`fx-${spec.id}`}>
      <div className="flex h-6 items-center justify-between">
        <h3 title={tipOf(spec, t)} className="flex cursor-default items-center gap-1.5 text-[13px] font-medium text-fg" onDoubleClick={() => f.set(p.id, p.default)}>
          <Icon icon={spec.icon} size={15} className="text-fg/45" />
          {label}
        </h3>
        <NumberBox label={label} value={db} range={range} digits={digitsOf(p.step)} unit={p.unit} onChange={(n) => f.set(p.id, n)} className="h-[18px] w-[5.25rem]" />
      </div>
      <span className="flex [&>span]:w-full">
        <Slider label={label} value={db} min={range[0]} max={range[1]} step={range[2]} onChange={(n) => f.set(p.id, n)} className="w-full" />
      </span>
      {note && db !== 0 && <p className="text-[11px] leading-snug text-fg/45">{t(note)}</p>}
      <Presets spec={spec} active={f.active} onPick={f.applyPreset} />
      <div className="flex items-center gap-1.5 pt-0.5">
        {fill && (
          <Button size="sm" variant="secondary" icon={fill.icon} disabled={!fillEn.ok} title={fillEn.ok ? tipOf(fill, t) : t(fillEn.why)} onClick={fillUp} data-testid="fx-fill">
            {t("拉滿")}
          </Button>
        )}
        <Button size="sm" variant="primary" className="ml-auto" disabled={!en.ok || db === 0} title={en.ok ? (db === 0 ? t("先拉到要加減多少") : undefined) : t(en.why)} onClick={() => void apply()} data-testid="fx-apply">
          {t("套用")}
        </Button>
      </div>
    </section>
  );
}

/** 一個效果：一顆開關。關＝這一段原本的聲音，開＝套上去；開著的點名字攤開欄位，動了欄位馬上生效。 */
function Item({ spec, mediaId, ctx, mine, open, onOpen }: { spec: EffectSpec; mediaId: string; ctx: EffectContext; mine: AudioEffect[]; open: boolean; onOpen: (open: boolean) => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const en = enabledFor(spec)();
  const on = mine.length > 0;
  const name = t(spec.simpleLabel ?? spec.title);
  const spots = mine.map(spotOf).join(",");
  const hasFields = spec.params.length > 0 || !!spec.exportOnly;

  const turn = async (next: boolean) => {
    const edits = useEdits.getState();
    if (!next) {
      edits.commit(mediaId, "移除效果", { effects: without(edits.effects[mediaId] ?? NONE, spec, new Set(mine.map(spotOf))) });
      return;
    }
    const ranges = rangesFor(spec, ctx);
    if (!ranges.length) return;
    const range = longest(ranges);
    let sug = spec.suggest?.(ctx, range) ?? null;
    if (spec.analyze) {
      // 要量才知道的（嗡聲是 50 還是 60 Hz）：量完再套
      setBusy(true);
      try {
        sug = (await spec.analyze(ctx, range)) ?? sug;
      } catch {
        /* 量不到就用上次的或預設值 */
      } finally {
        setBusy(false);
      }
    }
    const values = resolveValues(spec, null, { ...kept.get(spec.id), ...sug?.values });
    const err = spec.validate?.(values, ctx);
    if (err) return void toast.info(t(err));
    const app = buildFor(spec, values, ranges, ctx);
    if (app.kind !== "effects") return;
    edits.addEffects(mediaId, app.effects, app.label);
    onOpen(true);
  };

  return (
    <section className="border-t border-fg/10" data-testid={`fx-${spec.id}`}>
      <header className="flex h-9 items-center gap-2 px-3">
        <Switch label={name} on={on} disabled={busy || (!on && !en.ok)} title={!on && !en.ok ? t(en.why) : undefined} onChange={(v) => void turn(v)} />
        {on && hasFields ? (
          <button type="button" aria-expanded={open} title={tipOf(spec, t)} onClick={() => onOpen(!open)} className="flex h-9 min-w-0 flex-1 items-center gap-1.5 text-left text-[13px] font-medium text-fg" data-testid="fx-open">
            <Icon icon={spec.icon} size={15} className="text-accent" />
            {name}
            <Icon icon={open ? ChevronDown : ChevronRight} size={14} className="ml-auto text-fg/35" />
          </button>
        ) : (
          <h3 title={tipOf(spec, t)} className={`flex cursor-default items-center gap-1.5 text-[13px] ${on ? "font-medium text-fg" : "text-fg/70"}`}>
            <Icon icon={spec.icon} size={15} className={on ? "text-accent" : "text-fg/45"} />
            {name}
          </h3>
        )}
        {busy && <Spinner size={12} />}
      </header>
      {on && spots !== ctx.ranges.map(spotOf).join(",") && (
        <p className="px-3 pb-1.5 text-[11px] leading-snug text-fg/45" data-testid="fx-where">
          {t("套在 {range}，開關和數值是整段一起", { range: mine.length === 1 ? `${formatMs(mine[0].startMs, { millis: false })} – ${formatMs(mine[0].endMs, { millis: false })}` : t("{n} 段", { n: mine.length }) })}
        </p>
      )}
      {on && open && <Tune key={spots} spec={spec} mediaId={mediaId} ctx={ctx} mine={mine} />}
    </section>
  );
}

/** 開著的效果的欄位：顯示現在套著的數值，動了就寫回去（拉一趟只算一筆復原）。 */
function Tune({ spec, mediaId, ctx, mine }: { spec: EffectSpec; mediaId: string; ctx: EffectContext; mine: AudioEffect[] }) {
  const t = useT();
  const spots = mine.map(spotOf).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ranges = useMemo(() => mine.map((e) => ({ startMs: e.startMs, endMs: e.endMs })), [spots]);
  const sig = JSON.stringify(valuesOf(spec, mine[0]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const initial = useMemo(() => valuesOf(spec, mine[0]), [sig]);
  const f = useEffectForm({ spec, mediaId, ctx, ranges, initial });
  const { values, ab } = f;
  const [showAdvanced, setShowAdvanced] = useState(false);

  const dirty = useRef(false);
  // 連著拉算一筆復原；停手超過這麼久再動，就是新的一筆
  const stroke = useRef({ n: 0, at: 0 });
  const wrote = useRef(sig);
  const pending = useRef<(() => void) | null>(null);

  const write = (v: ParamValues) => {
    pending.current = null;
    dirty.current = false;
    const edits = useEdits.getState();
    const at = new Set(ranges.map(spotOf));
    const cur = edits.effects[mediaId] ?? NONE;
    const rest = without(cur, spec, at);
    // 這期間已經被關掉了（開關、復原）：不要又寫回去
    if (rest.length === cur.length) return;
    const app = spec.validate?.(v, ctx) ? null : buildFor(spec, v, ranges, ctx);
    const list = app?.kind === "effects" ? app.effects : [];
    if (!app || !list.length) {
      // 調到等於沒有效果（變聲 0 個半音）＝關掉
      edits.commit(mediaId, "移除效果", { effects: rest });
      return;
    }
    wrote.current = JSON.stringify(valuesOf(spec, list[0]));
    kept.set(spec.id, v);
    const now = Date.now();
    if (now - stroke.current.at > STROKE_MS) stroke.current.n++;
    stroke.current.at = now;
    edits.addEffects(mediaId, list, app.label, `fx:${spec.id}:${spots}:${stroke.current.n}`);
  };

  // 動了欄位：停手一下就套上去
  useEffect(() => {
    if (!dirty.current) return;
    const go = () => write(values);
    pending.current = go;
    const id = window.setTimeout(go, WRITE_MS);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values]);
  // 換一段、收起面板前：還沒寫進去的先寫
  useEffect(() => () => pending.current?.(), []);
  // 外面改了（復原、重做）：欄位跟著變
  useEffect(() => {
    if (sig === wrote.current) return;
    wrote.current = sig;
    dirty.current = false;
    pending.current = null;
    f.load(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const set = (id: string, v: ParamValue) => {
    dirty.current = true;
    f.set(id, v);
  };
  const pick = (p: EffectPreset) => {
    dirty.current = true;
    f.applyPreset(p);
  };

  // 輸出時才處理的（倒著播、變聲）：先算一小段來聽
  const want = useRef(false);
  const listen = () => {
    if (ab.pair) return ab.play("wet");
    want.current = true;
    void ab.run();
  };
  useEffect(() => {
    if (!ab.pair || !want.current) return;
    want.current = false;
    ab.play("wet");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ab.pair]);

  if (!spec.params.length && !spec.exportOnly) return null;
  return (
    <div className="space-y-2.5 px-3 pb-3">
      {f.main.map((p) => (
        <Param key={p.id} p={p} values={values} onSet={set} />
      ))}
      <Presets spec={spec} active={f.active} onPick={pick} />
      {f.advanced.length > 0 && (
        <div>
          <button type="button" aria-expanded={showAdvanced} onClick={() => setShowAdvanced((v) => !v)} className="flex items-center gap-1 text-[11px] text-fg/50 hover:text-fg/85">
            <Icon icon={showAdvanced ? ChevronDown : ChevronRight} size={12} />
            {t("進階")}
          </button>
          {showAdvanced && (
            <div className="mt-2 space-y-2.5">
              {f.advanced.map((p) => (
                <Param key={p.id} p={p} values={values} onSet={set} />
              ))}
            </div>
          )}
        </div>
      )}
      {spec.exportOnly && (
        <div className="flex items-center gap-2">
          <Button size="sm" variant={ab.playing === "wet" ? "primary" : "secondary"} icon={ab.playing === "wet" ? Pause : Play} loading={ab.busy} onClick={listen} data-testid="fx-listen">
            {t("試聽")}
          </Button>
          <p className="text-[11px] leading-snug text-fg/45">{t("輸出時才套上，平常播放聽不到")}</p>
          <audio ref={ab.audioRef} onEnded={ab.onEnded} className="hidden" />
        </div>
      )}
    </div>
  );
}
