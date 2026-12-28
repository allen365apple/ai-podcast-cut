// 最後更新：2026-12-28 19:57（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：欄位可以整份換成已經套上的數值（復原之後跟著變）
import { useEffect, useMemo, useRef, useState } from "react";
import type { CutRange } from "../analysis/cuts";
import { useT } from "../i18n";
import { useAbPreview } from "../preview/useAbPreview";
import { toast } from "../ui";
import { renderAbPair } from "./preview";
import { applyEffect, buildFor, longest } from "./registry";
import { advancedParams, applyPresetKeepMeasured, mainParams, matchingPreset, resolveValues, type EffectContext, type EffectPreset, type EffectSpec, type ParamValue, type ParamValues, type Suggestion } from "./spec";

/** 建議值裡真的有給值的 key（null / undefined 的 resolveValues 也不會吃）。 */
function suggestedKeys(v: Partial<ParamValues> | null | undefined): string[] {
  return v ? Object.keys(v).filter((k) => v[k] != null) : [];
}

/**
 * 一個效果的表單：目前的參數、建議值、預設、A/B 試聽、套用。
 * 做在哪幾段由呼叫的人給：對話框開的時候就定住；面板跟著現在選的走，換了選取、還沒動過參數就換成新的建議值。
 */
export function useEffectForm({ spec, mediaId, ctx, ranges, initial }: { spec: EffectSpec; mediaId: string; ctx: EffectContext; ranges: readonly CutRange[]; initial?: Partial<ParamValues> }) {
  const t = useT();
  const key = ranges.map((r) => `${r.startMs}-${r.endMs}`).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const range = useMemo(() => (ranges.length ? longest(ranges) : null), [key]);
  const syncSuggestion = useMemo(() => (range ? (spec.suggest?.(ctx, range) ?? null) : null), [spec, ctx, range]);
  // 要真的量過才知道的建議（嗡聲偵測…）：有範圍才跑，回來後蓋過同步的那份
  const [asyncSuggestion, setAsyncSuggestion] = useState<Suggestion | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  // 量測（analyze）掛了：值留預設，但要講出來，不然使用者以為底噪是量過的
  const [analyzeFailed, setAnalyzeFailed] = useState(false);
  const suggestion = asyncSuggestion ?? syncSuggestion;
  const [values, setValues] = useState<ParamValues>(() => resolveValues(spec, null, initial ?? syncSuggestion?.values ?? null));
  // 使用者動過參數之後，量測結果就只顯示不覆蓋
  const touched = useRef(false);
  // 目前的值是 suggest / analyze 給的那些 key（底噪…）：點 preset 時沒明確列到就留著，不退回預設
  const measuredKeys = useRef<Set<string>>(new Set(initial ? [] : suggestedKeys(syncSuggestion?.values)));
  // 使用者親手設過的 key（拉桿、preset 列到的）：換一段時這些留著，其他量出來的跟著新的那一段
  const userKeys = useRef<Set<string>>(new Set());
  const retake = (cur: ParamValues, next: Partial<ParamValues> | null | undefined): ParamValues => {
    const fresh = suggestedKeys(next).filter((k) => !userKeys.current.has(k));
    for (const k of fresh) measuredKeys.current.add(k);
    return fresh.length ? resolveValues(spec, null, { ...cur, ...Object.fromEntries(fresh.map((k) => [k, next![k]])) }) : cur;
  };

  const ab = useAbPreview(() => {
    if (!range) throw new Error(t("沒有可以試聽的內容"));
    // 範圍濾波（降噪…）有自己的試聽路徑：對來源檔直接切一段，不用等 Cutter 從 0 剪到這裡
    if (spec.preview) return spec.preview(values, range, ctx);
    return renderAbPair(mediaId, range, spec.build(values, range, ctx));
  });

  // 換了一段：試聽的那兩份過期；還沒動過參數就跟著新的建議值
  const seen = useRef(key);
  const moved = useRef(false);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    moved.current = true;
    ab.invalidate();
    setAsyncSuggestion(null);
    setAnalyzeFailed(false);
    if (initial) return;
    if (touched.current) return setValues((cur) => retake(cur, syncSuggestion?.values));
    setValues(resolveValues(spec, null, syncSuggestion?.values ?? null));
    measuredKeys.current = new Set(suggestedKeys(syncSuggestion?.values));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!spec.analyze || !range || initial) return;
    let alive = true;
    setAnalyzing(true);
    spec
      .analyze(ctx, range)
      .then((s) => {
        if (!alive || !s) return;
        setAsyncSuggestion(s);
        if (!touched.current) {
          setValues(resolveValues(spec, null, s.values));
          for (const k of suggestedKeys(s.values)) measuredKeys.current.add(k);
          ab.invalidate();
        } else if (moved.current) {
          // 動過參數、又換了一段：只更新量出來的（嗡聲頻率…），親手設的不動
          setValues((cur) => retake(cur, s.values));
          ab.invalidate();
        }
      })
      .catch(() => alive && setAnalyzeFailed(true))
      .finally(() => alive && setAnalyzing(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec, range]);

  const set = (id: string, v: ParamValue) => {
    touched.current = true;
    userKeys.current.add(id);
    setValues((cur) => resolveValues(spec, null, { ...cur, [id]: v }));
    ab.invalidate();
  };
  const applyPreset = (p: EffectPreset) => {
    touched.current = true;
    for (const k of suggestedKeys(p.values)) userKeys.current.add(k);
    setValues((cur) => applyPresetKeepMeasured(spec, p, cur, measuredKeys.current));
    ab.invalidate();
  };
  const takeSuggestion = () => {
    if (!suggestion) return;
    setValues(resolveValues(spec, null, suggestion.values));
    for (const k of suggestedKeys(suggestion.values)) measuredKeys.current.add(k);
    ab.invalidate();
  };
  /** 回到一開始的值（建議值，沒有就是預設）。 */
  const reset = () => {
    touched.current = false;
    userKeys.current.clear();
    setValues(resolveValues(spec, null, suggestion?.values ?? null));
    ab.invalidate();
  };
  /** 整份換成外面給的值（已經套在這一段上的那份；復原之後跟著變）。 */
  const load = (v: Partial<ParamValues>) => {
    setValues(resolveValues(spec, null, v));
    ab.invalidate();
  };
  /** 套用。參數不對（validate 擋下）回 false，其他都回 true。 */
  const apply = async (): Promise<boolean> => {
    if (!ranges.length) return false;
    const err = spec.validate?.(values, ctx);
    if (err) {
      toast.info(t(err));
      return false;
    }
    await applyEffect(buildFor(spec, values, ranges, ctx), mediaId);
    return true;
  };

  return { range, values, suggestion, analyzing: analyzing && !asyncSuggestion, analyzeFailed, active: matchingPreset(spec, values), main: mainParams(spec, false), advanced: advancedParams(spec), ab, set, applyPreset, takeSuggestion, reset, load, apply };
}
