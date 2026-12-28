// 最後更新：2026-12-28 17:54（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：效果面板補上噪音樣本、換一段時量測值跟著更新、效果的圖示改成 fx
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Gauge, MousePointerClick, Pause, Play, X } from "lucide-react";
import { effectLabel } from "../../analysis/effects";
import { needsSelection } from "../../commands/guards";
import { commandLabel } from "../../commands/menuModel";
import { command, runCommand, useCommandTick } from "../../commands/registry";
import { useT } from "../../i18n";
import { NumberBox } from "../../sound/panel/controls";
import { useEdits } from "../../store/edits";
import { useSoundPanel } from "../../store/soundPanel";
import { useTranscript } from "../../store/transcript";
import { formatMs } from "../../time";
import { Button, Icon, IconButton, Select, Slider, Spinner, Switch } from "../../ui/index";
import { allEffectSpecs, effectContext, effectSpec, enabledFor, rangesFor } from "../registry";
import type { EffectContext, EffectSpec, ParamSpec } from "../spec";
import { useEffectForm } from "../useEffectForm";

/** 剪 Podcast 最常用的三個，直接攤在最上面；其他收在下面兩組。 */
const TOP = ["effect.gain", "repair.denoise", "repair.declick"];
const NONE: never[] = [];
/** 上次開著哪一個：切去「聲音」再回來還在原地。 */
let lastOpen: string | null = TOP[0];

const digitsOf = (step = 1) => (String(step).split(".")[1] ?? "").length;

/** 右邊的效果面板：做在選的這一段上。 */
export default function EffectPanel({ mediaId }: { mediaId: string }) {
  const t = useT();
  useCommandTick();
  const local = useTranscript((s) => s.local[mediaId]);
  const transcript = useTranscript((s) => s.byMedia[mediaId]);
  const now = effectContext(mediaId);
  const key = now.ranges.map((r) => `${r.startMs}-${r.endMs}`).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ctx = useMemo(() => now, [mediaId, key, local, transcript, now.durationMs]);
  const picked = needsSelection().ok;
  const [openId, setOpen] = useState<string | null>(lastOpen);
  const setOpenId = (id: string | null) => setOpen((lastOpen = id));
  const [more, setMore] = useState<Record<string, boolean>>({});

  const specs = allEffectSpecs();
  const top = TOP.map(effectSpec).filter((s): s is EffectSpec => !!s);
  const rest = specs.filter((s) => !TOP.includes(s.id));
  const groups = [
    { id: "repair", title: t("更多修復"), list: rest.filter((s) => s.group === "repair") },
    { id: "effect", title: t("更多效果"), list: rest.filter((s) => s.group === "effect") },
  ].filter((g) => g.list.length);

  const total = ctx.ranges.reduce((n, r) => n + r.endMs - r.startMs, 0);
  const item = (spec: EffectSpec) => <Item key={spec.id} spec={spec} mediaId={mediaId} ctx={ctx} open={openId === spec.id} onToggle={() => setOpenId(openId === spec.id ? null : spec.id)} />;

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
        <Applied mediaId={mediaId} ctx={ctx} />
        {top.map(item)}
        {groups.map((g) => (
          <section key={g.id} className="border-t border-fg/10" data-testid={`effects-more-${g.id}`}>
            <button type="button" aria-expanded={!!more[g.id]} onClick={() => setMore({ ...more, [g.id]: !more[g.id] })} className="flex h-8 w-full items-center gap-1.5 px-3 text-xs text-fg/55 hover:bg-fg/5 hover:text-fg/85">
              <Icon icon={more[g.id] ? ChevronDown : ChevronRight} size={14} />
              {g.title}
              <span className="ml-auto tabular-nums text-fg/35">{g.list.length}</span>
            </button>
            {more[g.id] && g.list.map(item)}
          </section>
        ))}
        <button type="button" onClick={() => useSoundPanel.getState().show("sound")} className="mt-1 w-full border-t border-fg/10 px-3 py-2 text-left text-[11px] text-fg/45 hover:text-fg/85" data-testid="effects-to-sound">
          {t("整集的降噪、壓縮器、EQ 在「聲音」")}
        </button>
      </div>
    </>
  );
}

/** 這一段已經套了哪些效果，按 × 拿掉。 */
function Applied({ mediaId, ctx }: { mediaId: string; ctx: EffectContext }) {
  const t = useT();
  const all = useEdits((s) => s.effects[mediaId] ?? NONE);
  const here = all.filter((e) => ctx.ranges.some((r) => e.startMs < r.endMs && e.endMs > r.startMs));
  if (!here.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 border-t border-fg/10 px-3 py-2" data-testid="effects-applied">
      <span className="mr-1 text-[11px] text-fg/45">{t("已套用")}</span>
      {here.map((e) => (
        <span key={e.id} className="flex h-6 items-center gap-0.5 rounded bg-fg/10 pl-2 text-[11px] text-fg/80">
          {effectLabel(e)}
          <IconButton icon={X} label={t("移除「{name}」", { name: effectLabel(e) })} iconSize={12} box="h-6 w-5" onClick={() => useEdits.getState().removeEffect(mediaId, e.id)} />
        </span>
      ))}
    </div>
  );
}

/** 一個效果：標題一列，點開才看到欄位。 */
function Item({ spec, mediaId, ctx, open, onToggle }: { spec: EffectSpec; mediaId: string; ctx: EffectContext; open: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <section className="border-t border-fg/10" data-testid={`fx-${spec.id}`}>
      <button type="button" aria-expanded={open} title={`${t(spec.title)}\n${t(spec.blurb)}`} onClick={onToggle} className={`flex h-9 w-full items-center gap-2 px-3 text-[13px] hover:bg-fg/5 ${open ? "font-medium text-fg" : "text-fg/75"}`}>
        <Icon icon={spec.icon} size={15} className={open ? "text-accent" : "text-fg/45"} />
        {t(spec.simpleLabel ?? spec.title)}
        <Icon icon={open ? ChevronDown : ChevronRight} size={14} className="ml-auto text-fg/35" />
      </button>
      {open && <Form spec={spec} mediaId={mediaId} ctx={ctx} />}
    </section>
  );
}

function Form({ spec, mediaId, ctx }: { spec: EffectSpec; mediaId: string; ctx: EffectContext }) {
  const t = useT();
  const ranges = useMemo(() => rangesFor(spec, ctx), [spec, ctx]);
  const f = useEffectForm({ spec, mediaId, ctx, ranges });
  const { values, ab, suggestion } = f;
  const [showAdvanced, setShowAdvanced] = useState(false);
  const extras = (spec.panelCommands ?? []).map(command).filter((c): c is NonNullable<typeof c> => !!c);
  const en = enabledFor(spec)();
  const why = en.ok ? undefined : t(en.why);
  // 有聲音可以比才給試聽（配樂片段調音量沒有來源範圍）
  const canListen = en.ok && !!f.range && f.range.endMs > f.range.startMs;

  // 按「原始 / 處理後」：還沒算過就先算，算好接著播
  const want = useRef<"dry" | "wet" | null>(null);
  const listen = (which: "dry" | "wet") => {
    if (ab.pair) return ab.play(which);
    want.current = which;
    void ab.run();
  };
  useEffect(() => {
    if (!ab.pair || !want.current) return;
    const which = want.current;
    want.current = null;
    ab.play(which);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ab.pair]);

  const apply = async () => {
    if (!(await f.apply())) return;
    // 音量是「再加多少」：套完歸零，不然看起來像還沒套
    if (spec.live) f.reset();
  };

  const param = (p: ParamSpec) => {
    const v = values[p.id];
    const note = p.describe?.(v, values);
    const label = t(p.label);
    const tip = p.hint ? t(p.hint) : label;
    if (p.kind === "slider") {
      const range = [p.min ?? 0, p.max ?? 100, p.step ?? 1] as const;
      return (
        <div key={p.id} title={tip}>
          <div className="flex items-center justify-between">
            <span className="cursor-default select-none truncate text-xs text-fg/65" onDoubleClick={() => f.set(p.id, p.default)}>
              {label}
            </span>
            <NumberBox label={label} value={Number(v)} range={range} digits={digitsOf(p.step)} unit={p.unit} onChange={(n) => f.set(p.id, n)} className="h-[18px] w-[5.25rem]" />
          </div>
          <span className="-mt-0.5 flex [&>span]:w-full">
            <Slider label={label} value={Number(v)} min={range[0]} max={range[1]} step={range[2]} onChange={(n) => f.set(p.id, n)} className="w-full" />
          </span>
          {note && <p className="text-[11px] leading-snug text-fg/45">{t(note)}</p>}
        </div>
      );
    }
    if (p.kind === "select") {
      return (
        <label key={p.id} className="flex items-center justify-between gap-3 text-xs text-fg/65" title={tip}>
          {label}
          <Select value={String(v)} onChange={(e) => f.set(p.id, e.target.value)} className="max-w-[11rem]">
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
      <div key={p.id} className="flex items-center gap-2 text-xs text-fg/65" title={tip}>
        <Switch label={label} on={!!v} onChange={(on) => f.set(p.id, on)} />
        {label}
      </div>
    );
  };

  return (
    <div className="space-y-2.5 px-3 pb-3 pt-0.5">
      {f.main.map(param)}
      {(spec.presets.length > 0 || suggestion) && (
        <div className="flex flex-wrap gap-1">
          {spec.presets.map((p) => (
            <Button key={p.id} size="sm" variant={f.active?.id === p.id ? "primary" : "ghost"} onClick={() => f.applyPreset(p)} className="!px-2">
              {t(p.short ?? p.label, p.labelParams)}
            </Button>
          ))}
          {suggestion && (
            <Button size="sm" variant="ghost" icon={Gauge} onClick={f.takeSuggestion} title={t(suggestion.summary)} className="!px-2">
              {t("用建議值")}
            </Button>
          )}
        </div>
      )}
      {f.analyzing && (
        <div className="flex items-center gap-2 text-[11px] text-fg/55">
          <Spinner size={12} />
          {t("量測中…")}
        </div>
      )}
      {f.analyzeFailed && <div className="text-[11px] text-warning">{t("量測失敗，先用預設值")}</div>}
      {(f.advanced.length > 0 || extras.length > 0) && (
        <div>
          <button type="button" aria-expanded={showAdvanced} onClick={() => setShowAdvanced((v) => !v)} className="flex items-center gap-1 text-[11px] text-fg/50 hover:text-fg/85">
            <Icon icon={showAdvanced ? ChevronDown : ChevronRight} size={12} />
            {t("進階")}
          </button>
          {showAdvanced && (
            <div className="mt-2 space-y-2.5">
              {f.advanced.map(param)}
              {extras.map((c) => {
                const ok = c.enabled();
                return (
                  <Button key={c.id} size="sm" variant="secondary" icon={c.icon} disabled={!ok.ok} title={ok.ok ? undefined : t(ok.why)} onClick={() => void runCommand(c.id, "toolbar")}>
                    {commandLabel(c)}
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      )}
      <div className="flex items-center gap-1.5 pt-0.5">
        <Button size="sm" variant={ab.playing === "dry" ? "primary" : "secondary"} icon={ab.playing === "dry" ? Pause : Play} disabled={!canListen || ab.busy} title={why ?? t("聽這一段原本的聲音")} onClick={() => listen("dry")} data-testid="fx-dry">
          {t("原始")}
        </Button>
        <Button size="sm" variant={ab.playing === "wet" ? "primary" : "secondary"} icon={ab.playing === "wet" ? Pause : Play} loading={ab.busy} disabled={!canListen} title={why ?? t("聽套用之後的聲音")} onClick={() => listen("wet")} data-testid="fx-wet">
          {t("處理後")}
        </Button>
        <Button size="sm" variant="primary" className="ml-auto" disabled={!en.ok || ab.busy} title={why} onClick={() => void apply()} data-testid="fx-apply">
          {t("套用")}
        </Button>
      </div>
      {!spec.live && <p className="text-[11px] leading-snug text-fg/45">{t("輸出時才處理。平常播放聽不到，先按「處理後」聽")}</p>}
      <audio ref={ab.audioRef} onEnded={ab.onEnded} className="hidden" />
    </div>
  );
}
