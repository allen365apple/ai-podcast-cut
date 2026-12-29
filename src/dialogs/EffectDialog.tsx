// 最後更新：2026-12-28 17:44（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：左上角加節目標誌與名稱；效果與修復從選單搬到右上角的效果面板
import { useState } from "react";
import { Pause, Play, Gauge } from "lucide-react";
import type { CutRange } from "../analysis/cuts";
import { abWindow } from "../effects/preview";
import { effectContext, effectSpec, rangesFor } from "../effects/registry";
import type { EffectSpec, ParamSpec, ParamValues } from "../effects/spec";
import { useEffectForm } from "../effects/useEffectForm";
import { useT } from "../i18n";
import { formatMs } from "../time";
import { Button, Field, Modal, Select, Spinner, Hint } from "../ui/index";

/**
 * 通用效果對話框：blurb → 主參數（≤3）→ 預設 chips → A/B 試聽 → 進階（可收合）→ 取消 / 套用。
 * 長什麼樣由 EffectSpec 決定，這裡只是畫。
 */
export default function EffectDialog(props: { mediaId: string; specId: string; initial?: Partial<ParamValues>; ranges?: CutRange[]; onClose: () => void }) {
  const spec = effectSpec(props.specId);
  return spec ? <Body {...props} spec={spec} /> : null;
}

function Body({
  mediaId: mediaIdProp,
  spec,
  initial,
  ranges: rangesProp,
  onClose,
}: {
  mediaId: string;
  spec: EffectSpec;
  initial?: Partial<ParamValues>;
  ranges?: CutRange[];
  onClose: () => void;
}) {
  const t = useT();
  // 開對話框當下的媒體與範圍就定下來 —— 使用者中途切檔 / 改選取不該讓「套用」跑到別的地方
  const [mediaId] = useState(mediaIdProp);
  const [ctx] = useState(() => effectContext(mediaId));
  const [ranges] = useState(() => rangesProp ?? rangesFor(spec, ctx));
  const [showAdvanced, setShowAdvanced] = useState(false);
  const f = useEffectForm({ spec, mediaId, ctx, ranges, initial });
  const { range, values, suggestion, ab, set, applyPreset, takeSuggestion, active } = f;

  if (!range) {
    return (
      <Modal open onClose={onClose} title={t(spec.title)} icon={spec.icon} size="sm" footer={<Button onClick={onClose}>{t("關閉")}</Button>}>
        <div className="text-sm text-fg/70">{t("先在波形上拖一段")}</div>
      </Modal>
    );
  }

  const main = f.main;
  const adv = f.advanced;
  const win = abWindow(range);
  const apply = async () => {
    if (await f.apply()) onClose();
  };

  const renderParam = (p: ParamSpec) => {
    const v = values[p.id];
    const note = p.describe?.(v, values);
    if (p.kind === "slider") {
      return (
        <Field key={p.id} label={`${t(p.label)}　${typeof v === "number" ? `${v > 0 && p.unit === "dB" ? "+" : ""}${v}${p.unit ? ` ${p.unit}` : ""}` : String(v)}`} hint={note ? t(note) : p.hint ? t(p.hint) : undefined}>
          <input type="range" min={p.min} max={p.max} step={p.step ?? 1} value={Number(v)} onChange={(e) => set(p.id, Number(e.target.value))} className="w-full" />
        </Field>
      );
    }
    if (p.kind === "select") {
      return (
        <Field key={p.id} label={t(p.label)} hint={note ? t(note) : p.hint ? t(p.hint) : undefined}>
          <Select value={String(v)} onChange={(e) => set(p.id, e.target.value)}>
            {(p.options ?? []).map((o) => (
              <option key={o.value} value={o.value}>
                {t(o.label)}
              </option>
            ))}
          </Select>
        </Field>
      );
    }
    return (
      <label key={p.id} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={!!v} onChange={(e) => set(p.id, e.target.checked)} />
        <span>
          {t(p.label)}
          {(note || p.hint) && <span className="block text-[11px] text-fg/45">{t(note ?? p.hint!)}</span>}
        </span>
      </label>
    );
  };

  return (
    <Modal
      open
      onClose={ab.busy ? () => {} : onClose}
      title={t(spec.title)}
      icon={spec.icon}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={ab.busy}>
            {t("取消")}
          </Button>
          <Button variant="primary" onClick={() => void apply()} disabled={ab.busy} data-testid="effect-apply">
            {t("套用")}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="text-fg/70">{t(spec.blurb)}</div>
        <div className="mono text-[11px] text-fg/45 tabular-nums">
          {formatMs(range.startMs, { millis: false })} – {formatMs(range.endMs, { millis: false })} · {((range.endMs - range.startMs) / 1000).toFixed(1)}s
        </div>
        {f.analyzing && (
          <div className="flex items-center gap-2 text-xs text-fg/55">
            <Spinner size={12} />
            {t("量測中…")}
          </div>
        )}
        {suggestion && (
          <div className="rounded-md border border-fg/10 px-3 py-2 text-xs text-fg/70" data-testid="effect-suggestion">
            {suggestion.summary}
          </div>
        )}
        {f.analyzeFailed && (
          <div className="text-[11px] text-warning" data-testid="effect-analyze-failed">
            {t("量測失敗，先用預設值")}
          </div>
        )}

        {main.map(renderParam)}

        {(spec.presets.length > 0 || suggestion) && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-fg/40 mr-1">{t("預設")}</span>
            {spec.presets.map((p) => (
              <Button key={p.id} size="sm" variant={active?.id === p.id ? "primary" : "ghost"} onClick={() => applyPreset(p)}>
                {t(p.label, p.labelParams)}
              </Button>
            ))}
            {suggestion && (
              <Button size="sm" variant="ghost" icon={Gauge} onClick={takeSuggestion}>
                {t("用建議值")}
              </Button>
            )}
          </div>
        )}

        <div className="rounded-md border border-fg/10 px-3 py-2 space-y-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-fg/55">{t("A / B 試聽")}</span>
            <span className="mono text-fg/70 tabular-nums">
              {formatMs(win.startMs, { millis: false })} +{((win.endMs - win.startMs) / 1000).toFixed(0)}s
            </span>
            <Button size="sm" variant="secondary" className="ml-auto" onClick={() => void ab.run()} disabled={ab.busy}>
              {ab.busy ? <Spinner size={13} /> : null}
              {ab.pair ? t("重新產生") : t("產生兩份試聽")}
            </Button>
          </div>
          {ab.pair ? (
            <div className="flex gap-2">
              <Button size="sm" variant={ab.playing === "dry" ? "primary" : "secondary"} icon={ab.playing === "dry" ? Pause : Play} onClick={() => ab.play("dry")}>
                {t("原始")}
              </Button>
              <Button size="sm" variant={ab.playing === "wet" ? "primary" : "secondary"} icon={ab.playing === "wet" ? Pause : Play} onClick={() => ab.play("wet")}>
                {t("處理後")}
              </Button>
            </div>
          ) : (
            <Hint inTitle text={t("按上面的按鈕算出同一段的兩個版本，來回聽比較準")} />
          )}
        </div>

        {adv.length > 0 && (
          <div>
            <button type="button" onClick={() => setShowAdvanced((v) => !v)} className="text-xs text-fg/55 hover:text-fg/85">
              {showAdvanced ? "▾" : "▸"} {t("進階")}
            </button>
            {showAdvanced && <div className="mt-2 space-y-3">{adv.map(renderParam)}</div>}
          </div>
        )}
        <audio ref={ab.audioRef} onEnded={ab.onEnded} className="hidden" />
      </div>
    </Modal>
  );
}
