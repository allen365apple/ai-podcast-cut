// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：效果改套在片段上
import { isCleanupActive } from "../analysis/cleanup";
import { needsMedia, needsSelection, needsVoice } from "../commands/guards";
import type { Command, Enabled } from "../commands/types";
import { withUndoToast } from "../commands/undoToast";
import { t } from "../i18n";
import { useCleanup } from "../store/cleanup";
import { openDialog } from "../store/dialogs";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import type { CutRange } from "../analysis/cuts";
import { useTranscript } from "../store/transcript";
import { gainSelected, selectedSource } from "../timeline/actions";
import { toast } from "../ui";
import { resolveValues, type EffectApplication, type EffectContext, type EffectSpec, type ParamValues, type Suggestion } from "./spec";

/**
 * 效果 spec 的登記處。`registerEffectSpec(spec)` 回傳它產生的指令：
 * - `${id}.dialog`：開 EffectDialog
 * - `${id}.preset.<p>`：直接套 preset（增益 +6 / −6 那種一鍵）
 * - `${id}.quick`：有 suggest 才有 —— 用建議值直接套
 * 選單 / 右鍵 / 命令面板 / 簡易面板都只看指令表，所以之後加一個效果只要寫一支 spec。
 */

const specs = new Map<string, EffectSpec>();

export function effectSpec(id: string): EffectSpec | undefined {
  return specs.get(id);
}

export function allEffectSpecs(): EffectSpec[] {
  return [...specs.values()];
}

export function effectContext(mediaId: string): EffectContext {
  const p = useProject.getState();
  const media = p.media.find((m) => m.id === mediaId);
  const tr = useTranscript.getState();
  return {
    mediaId,
    local: tr.local[mediaId] ?? null,
    transcript: tr.byMedia[mediaId] ?? null,
    ranges: selectedSource(),
    durationMs: media?.probe?.duration_ms ?? tr.byMedia[mediaId]?.durationMs ?? 0,
  };
}

/** 依 scope 決定做在錄音的哪幾段；沒有選到就是空的。 */
export function rangesFor(spec: EffectSpec, ctx: EffectContext): CutRange[] {
  if (ctx.ranges.length && spec.scope !== "file") return ctx.ranges;
  if (spec.scope === "selection") return spec.anyClip ? [{ startMs: 0, endMs: 0 }] : [];
  return ctx.durationMs > 0 ? [{ startMs: 0, endMs: ctx.durationMs }] : [];
}

/** 最長的那一段：量測、試聽用它代表。 */
export const longest = (ranges: readonly CutRange[]): CutRange => ranges.reduce((a, r) => (r.endMs - r.startMs > a.endMs - a.startMs ? r : a));

/** 每一段各做一次，合成一筆。音量是調選到的片段，整檔修聲只有一份，都不用分段。 */
export function buildFor(spec: EffectSpec, values: ParamValues, ranges: readonly CutRange[], ctx: EffectContext): EffectApplication {
  const first = spec.build(values, longest(ranges), ctx);
  if (first.kind !== "effects" || ranges.length < 2) return first;
  return { ...first, effects: ranges.flatMap((r) => {
    const app = spec.build(values, r, ctx);
    return app.kind === "effects" ? app.effects : [];
  }) };
}

function enabledFor(spec: EffectSpec): () => Enabled {
  return spec.scope !== "selection" ? needsMedia : spec.anyClip ? needsSelection : needsVoice;
}

/**
 * 套用一個效果並給復原提示。`note` 是建議值的一句話（量到什麼、是不是估的），
 * 接在提示後面 —— 使用者才看得出「為什麼是這個數字」。
 */
export async function applyEffect(app: EffectApplication, mediaId: string, note?: string): Promise<void> {
  const applied = t("已套用：{label}", { label: app.label });
  const text = note ? `${applied} · ${note}` : applied;
  if (app.kind !== "cleanup") {
    // 沒有東西要套（例如降噪建議 0 dB）就直說，不要假裝套了
    if (app.kind === "gain" ? !app.db : !app.effects.length) {
      toast.info(t("量起來不需要處理"));
      return;
    }
    await withUndoToast(text, () => (app.kind === "gain" ? void gainSelected(app.db) : useEdits.getState().addEffects(mediaId, app.effects, app.label)));
  } else {
    const prev = useCleanup.getState().byMedia[mediaId] ?? null;
    useCleanup.getState().set(mediaId, isCleanupActive(app.spec) ? app.spec : null);
    useProject.getState().markDirty();
    toast.undo(text, () => {
      useCleanup.getState().set(mediaId, prev);
      useProject.getState().markDirty();
    });
  }
}

function applyNow(spec: EffectSpec, values: ReturnType<typeof resolveValues>, note?: string): void {
  const id = useProject.getState().activeMediaId;
  if (!id) return;
  const ctx = effectContext(id);
  const ranges = rangesFor(spec, ctx);
  if (!ranges.length) return;
  const err = spec.validate?.(values, ctx);
  if (err) {
    toast.info(t(err));
    return;
  }
  void applyEffect(buildFor(spec, values, ranges, ctx), id, note);
}

/** 建議值的一句話：量到什麼；不是實測就講明白（summary 可能已翻譯，t() 對翻過的字串是 identity）。 */
function suggestionNote(sug: Suggestion): string {
  const parts = [t(sug.summary)];
  if (sug.confidence === "heuristic") parts.push(t("估計值，非實測"));
  else if (sug.confidence === "default") parts.push(t("未量測，用一般值"));
  return parts.join(" · ");
}

/**
 * 建議值本身就是「不用處理」（降噪 0 dB）？clamp 會把 0 拉到滑桿下限再套下去，
 * 所以拿**原始**建議值先問一次 build：產不出效果就是 no-op。
 */
function suggestionIsNoop(spec: EffectSpec, sug: Suggestion, values: ReturnType<typeof resolveValues>, range: CutRange, ctx: EffectContext): boolean {
  const raw = { ...values };
  for (const [k, v] of Object.entries(sug.values)) if (v != null) raw[k] = v;
  const probe = spec.build(raw, range, ctx);
  return probe.kind === "effects" ? !probe.effects.length : probe.kind === "gain" && !probe.db;
}

export function commandsForSpec(spec: EffectSpec): Command[] {
  const base = { group: spec.group, section: spec.section, icon: spec.icon, surfaces: ["menu", "palette", "context"] as Command["surfaces"], keywords: spec.keywords };
  const cmds: Command[] = [];
  // 沒有參數、沒有預設、沒有建議值：開對話框只是多一步，直接給一顆指令
  if (!spec.params.length && !spec.presets.length && !spec.suggest) {
    return [
      {
        ...base,
        id: spec.id,
        title: spec.title,
        simple: !!spec.simpleLabel,
        simpleLabel: spec.simpleLabel,
        simpleHint: spec.simpleHint,
        simpleOrder: spec.simpleOrder,
        enabled: enabledFor(spec),
        run: () => applyNow(spec, resolveValues(spec)),
      },
    ];
  }
  if (spec.suggest) {
    cmds.push({
      ...base,
      id: `${spec.id}.quick`,
      title: "{name}（建議值）",
      titleParams: { name: t(spec.title) },
      pairId: spec.id,
      variant: "quick",
      simple: true,
      simpleLabel: spec.simpleLabel,
      simpleHint: spec.simpleHint,
      simpleOrder: spec.simpleOrder,
      enabled: enabledFor(spec),
      run: () => {
        const id = useProject.getState().activeMediaId;
        if (!id) return;
        const ctx = effectContext(id);
        const ranges = rangesFor(spec, ctx);
        if (!ranges.length) return;
        const range = longest(ranges);
        const sug = spec.suggest!(ctx, range);
        const values = resolveValues(spec, spec.presets[0] ?? null, sug?.values ?? null);
        if (sug && suggestionIsNoop(spec, sug, values, range, ctx)) {
          toast.info(t("量起來不需要處理"));
          return;
        }
        // 復原提示帶上建議的理由與可信度，不然「（建議值）」套完只看到一個數字
        applyNow(spec, values, sug ? suggestionNote(sug) : undefined);
      },
    });
  }
  for (const p of spec.presets) {
    cmds.push({
      ...base,
      id: `${spec.id}.preset.${p.id}`,
      title: p.label,
      titleParams: p.labelParams,
      enabled: enabledFor(spec),
      run: () => applyNow(spec, resolveValues(spec, p)),
    });
  }
  cmds.push({
    ...base,
    id: `${spec.id}.dialog`,
    title: "{name}…",
    titleParams: { name: t(spec.title) },
    pairId: spec.id,
    variant: "dialog",
    enabled: enabledFor(spec),
    run: () => {
      const id = useProject.getState().activeMediaId;
      if (!id) return;
      openDialog("effect", { specId: spec.id, ranges: rangesFor(spec, effectContext(id)) });
    },
  });
  return cmds;
}

export function registerEffectSpec(spec: EffectSpec): Command[] {
  specs.set(spec.id, spec);
  return commandsForSpec(spec);
}
