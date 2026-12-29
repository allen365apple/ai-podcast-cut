// 最後更新：2026-12-29 17:00（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：併入入點出點預設輸出那一段；輸出整集時可以存下剪輯經驗並顯示摘要
import { useEffect, useMemo, useState } from "react";
import { useTranscript } from "../store/transcript";
import { ArrowDownToLine, ArrowRight, FolderOpen, Play, Scissors, Send } from "lucide-react";
import { api, errMessage, type RenderDone, type RenderProgress } from "../api";
import type { CutRange } from "../analysis/cuts";
import { Button, Field, FormGrid, Input, Modal, Segmented, Select } from "../ui/index";
import { pickSaveFile, toast, uiPrompt } from "../ui";
import { useT } from "../i18n";
import { openPublish } from "../commands/appActions";
import { isWeb } from "../web/env";
import { withUndoToast } from "../commands/undoToast";
import { pause, seekSrc, togglePlayback } from "../engine/player";
import { buildRenderPlan, defaultOutPath, runRender, withSuffix, type RenderFormat } from "../pipeline/render";
import { FORMATS, RENDER_FORMATS } from "../analysis/formats";
import { renderStems, stemsOf, type StemProgress } from "../pipeline/stems";
import { useEdits } from "../store/edits";
import {
  LOUDNESS_TARGETS,
  allPresets,
  matchPreset,
  parseUserPresets,
  removeUserPreset,
  saveUserPreset,
  type ExportPreset,
} from "../analysis/exportPresets";
import { hasBlocker, preflight } from "../analysis/preflight";
import { qcFor } from "../pipeline/audioQc";
import { alreadyRepaired, repairsForQc, type RepairPlan } from "../analysis/fx/repairs";
import type { AudioEffect } from "../analysis/effects";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { summaryLines, type CutNotes } from "../journal/report";
import { readKeep, rememberKeep, saveNotes } from "../journal/save";
import { usePublish } from "../store/shownotes";
import { useSettings } from "../store/settings";
import { useSound } from "../store/sound";
import { outlook } from "../sound/spec";
import { checkCompliance, explainMiss, TRUE_PEAK_DBTP } from "../analysis/loudness/compliance";
import { formatMs } from "../time";
import { useDerived } from "../tracks/current";
import { toOut } from "../tracks/derive";
import { endOf, type Timeline } from "../tracks/model";

const NO_EFFECTS: AudioEffect[] = [];
/** 比這短的是音效，不用變小聲。 */
const MUSIC_MS = 10_000;

/** 有幾條配樂軌跟人聲疊在一起、又沒開「說話時變小聲」。 */
function loudMusic(tl: Timeline, mediaId: string): number {
  const main = tl.tracks[0].clips;
  return tl.tracks.slice(1).filter((x) => !x.muted && !x.duck && x.clips.some((c) => c.mediaId !== mediaId && !c.muted && c.outMs - c.inMs >= MUSIC_MS && main.some((m) => m.startMs < endOf(c) && endOf(m) > c.startMs))).length;
}

/** 前端的形狀 → 設定檔的形狀（Rust 端是 snake_case）。 */
function toStored(p: ExportPreset) {
  return { id: p.id, label: p.label, format: p.format, target_lufs: p.targetLufs, leveling: p.leveling, stems: p.stems };
}

export default function RenderDialog({
  mediaId,
  onClose,
  range: marked = null,
}: {
  mediaId: string;
  onClose: () => void;
  /** 入點、出點標出來的那一段（剪完之後的時間）。預設就輸出它，可以改回整集；檔名多加 _clip。 */
  range?: CutRange | null;
}) {
  const t = useT();
  const [part, setPart] = useState(!!marked);
  const range = part ? marked : null;
  const d = useDerived(mediaId);
  const media = useProject((s) => s.media.find((m) => m.id === mediaId) ?? null);
  const ceiling = useEdits((s) => s.sounds[mediaId]?.ceilingDb) ?? TRUE_PEAK_DBTP;
  const projTarget = useProject((s) => s.targetLufs);
  const projectName = useProject((s) => s.name);
  const settings = useSettings((s) => s.s);
  const [format, setFormat] = useState<RenderFormat>("mp3");
  const [outPath, setOutPath] = useState("");
  // 預設關：多數 podcast 要的是「打到目標」，被壓一點無所謂。
  // 訪談 / 有音樂的節目才會寧可小聲也要保住動態。
  const [preserveDynamics, setPreserveDynamics] = useState(false);
  const [leveling, setLeveling] = useState(useProject.getState().leveling);
  const [stems, setStems] = useState(false);
  const [stemStep, setStemStep] = useState<StemProgress | null>(null);
  // 只有一條軌有聲音的話沒有東西可以分
  const stemNames = useMemo(() => stemsOf(d.tl).slice(1).map((x) => x.label), [d.tl]);
  const canSplit = stemNames.length > 0 && !range;
  const [target, setTarget] = useState<number>(projTarget || settings.target_lufs || -16);

  // 輸出預設集（Premiere / Audition 的 Export Presets）：每一集都要重複做的
  // 四個決定（格式 / 響度 / 逐段平衡 / 分軌）其實只有幾種固定組合
  const userPresets = useMemo(() => parseUserPresets(settings.export_presets), [settings.export_presets]);
  const presets = useMemo(() => allPresets(userPresets), [userPresets]);
  const shape = { format, targetLufs: target, leveling, stems };
  const active = matchPreset(shape, userPresets);
  const suffix = active?.suffix ?? "";

  const applyPreset = (id: string) => {
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    setFormat(p.format);
    setTarget(p.targetLufs);
    setLeveling(p.leveling);
    setStems(p.stems && canSplit);
  };
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<RenderProgress | null>(null);
  const [done, setDone] = useState<RenderDone | null>(null);
  // 剪輯經驗：要不要存（每台電腦記得上次的選擇）、這次存出來的那一份
  const [keepNotes, setKeepNotes] = useState(readKeep);
  const [notes, setNotes] = useState<{ notes: CutNotes; path: string } | null>(null);
  // 整集輸出好了、也有逐字稿：下一步就是上架（只輸出一段的不算）
  const hasWords = useTranscript((s) => (s.byMedia[mediaId]?.sentences.length ?? 0) > 0);
  const next = isWeb() && !!done?.ok && !range && hasWords;

  useEffect(() => {
    if (!media) return;
    const base = defaultOutPath(media, format, settings.output_dir, projectName);
    setOutPath(withSuffix(base, `${suffix}${range ? "_clip" : ""}`));
  }, [media, format, settings.output_dir, range, suffix, projectName]);

  const built = useMemo(
    () => (media ? buildRenderPlan(mediaId, { format, outPath, leveling, targetLufs: target, rangeMs: range }) : null),
    [media, mediaId, format, outPath, leveling, target, range, d], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // 輸出前檢查：驗收都在輸出之後，但有些問題按下輸出前就看得出來
  // 聲音體檢（削波 / 音量突變 / 直流偏移 / 長空白）也在這裡一起報 —— 那些逐字稿看不出來
  const qc = useMemo(() => qcFor(mediaId), [mediaId, d]); // eslint-disable-line react-hooks/exhaustive-deps
  const findings = useMemo(() => preflight({ srcMs: d.srcMs, outMs: d.outMs, loudMusic: loudMusic(d.tl, mediaId), qc: qc?.summary, qcAt: qc?.at }), [d, mediaId, qc]);
  const blocked = hasBlocker(findings);
  // 聲音體檢的一鍵修：削波 → 去削波效果、DC → 整檔 DC 修正（輸出時才套，可 undo）
  const gainDb = useEdits((s) => s.sounds[mediaId]?.gainDb ?? null);
  const manual = gainDb !== null;
  const { lufs } = outlook(gainDb, useSound((s) => s.fits[mediaId]), target);
  const storedEffects = useEdits((s) => s.effects[mediaId] ?? NO_EFFECTS);
  const repairPlans = useMemo(() => (qc ? repairsForQc(qc.findings, media?.probe?.duration_ms ?? 0) : []), [qc, media]);
  const repairFor = (id: string): RepairPlan | undefined => repairPlans.find((p) => (id === "qc-clipping" ? p.kind === "clipping" : id === "qc-dc" ? p.kind === "dc_offset" : false));
  const applyRepair = (plan: RepairPlan) =>
    void withUndoToast(t("已加修復：{label}（輸出時套用）", { label: plan.label }), () => useEdits.getState().addEffects(mediaId, plan.effects, plan.label));

  const gainRange = useMemo(() => {
    if (!built?.levels.length) return null;
    const gs = built.levels.map((g) => g.gainDb);
    return [Math.min(...gs), Math.max(...gs)] as const;
  }, [built]);

  const start = async () => {
    if (!media || !outPath.trim()) return;
    setBusy(true);
    setDone(null);
    setNotes(null);
    pause();
    try {
      const base = { format, outPath: outPath.trim(), leveling, targetLufs: target, rangeMs: range, preserveDynamics };
      const split = stems && canSplit ? await renderStems(mediaId, d.tl, base, setStemStep) : null;
      const r = split?.done ?? (await runRender(mediaId, base, setProgress));
      setDone(r);
      // 整集的成品（不是只輸出一段、也不是分軌）：記下在哪裡，上架台可以直接帶人去找
      if (r.ok && r.out_path && !range && !split) usePublish.getState().setOutput(mediaId, { path: r.out_path, at: new Date().toISOString(), outMs: d.outMs });
      // 整集輸出好了才存剪輯經驗；存不成功不算輸出失敗
      if (r.ok && r.out_path && !range && keepNotes) {
        try {
          setNotes(await saveNotes(mediaId, r.out_path));
        } catch (e) {
          toast.error(t("剪輯經驗沒有存成功：{why}", { why: errMessage(e) }));
        }
      }
      if (!r.ok) {
        if (r.error !== "已取消") toast.error(r.error ?? t("輸出失敗"));
      } else if (split) toast.success(t("分軌輸出完成：{files}", { files: split.labels.join("、") }));
      else toast.success(t("輸出完成：{lufs} LUFS", { lufs: r.output_lufs?.toFixed(1) ?? "?" }));
    } catch (e) {
      toast.error(errMessage(e));
    } finally {
      setBusy(false);
      setProgress(null);
      setStemStep(null);
    }
  };

  const compliance = useMemo(
    () =>
      done?.ok
        ? checkCompliance({
            outputLufs: done.output_lufs,
            outputTp: done.output_tp,
            targetLufs: target,
            truePeakDbtp: ceiling,
          })
        : null,
    [done, target, ceiling],
  );
  const miss = useMemo(
    () => (done?.ok ? explainMiss({ outputLufs: done.output_lufs, outputTp: done.output_tp, targetLufs: target, manual, truePeakDbtp: ceiling }) : null),
    [done, target, manual, ceiling],
  );

  const STAGE: Record<RenderProgress["stage"], string> = { cut: t("混音"), fx: t("範圍濾波"), measure: t("量測響度"), encode: t("編碼") };

  // 量測響度要把整集聽一遍，ffmpeg 不回報進度：畫成跑動的條，不要停在 0% 像當掉
  const waiting = busy && (!progress || (progress.stage === "measure" && progress.pct <= 0));

  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title={t("輸出")}
      icon={ArrowDownToLine}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("關閉")}
          </Button>
          {done?.ok && done.out_path && (
            <>
              <Button icon={FolderOpen} onClick={() => void api.openPath(done.out_path!)}>
                {t("開啟資料夾")}
              </Button>
            </>
          )}
          <Button variant={next ? "secondary" : "primary"} onClick={() => void start()} loading={busy} disabled={!built || blocked || !outPath.trim()} data-testid="render-go">
            {t("輸出")}
          </Button>
          {next && (
            <Button
              variant="primary"
              icon={Send}
              title={t("成品存好了。下一步：寫標題、簡介、章節和貼文")}
              onClick={() => {
                onClose();
                void openPublish();
              }}
              data-testid="render-publish"
            >
              {t("去上架")}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {marked && (
          <Segmented
            full
            ariaLabel={t("輸出範圍")}
            value={part ? "marks" : "all"}
            onChange={(v) => !busy && setPart(v === "marks")}
            options={[
              { value: "marks", label: `${t("入點到出點")}　${formatMs(marked.startMs, { millis: false })}–${formatMs(marked.endMs, { millis: false })}` },
              { value: "all", label: t("整集") },
            ]}
          />
        )}
        {media && built && (
          <div
            className="flex items-center gap-2"
            data-testid="render-summary"
            title={[
              t("剪掉 {s} 秒、{n} 刀", { s: (d.cuts.reduce((s, c) => s + c.endMs - c.startMs, 0) / 1000).toFixed(1), n: d.cuts.length }),
              ...(gainRange ? [t("響度平衡：{n} 段，增益 {a} ~ {b} dB", { n: built.levels.length, a: gainRange[0].toFixed(1), b: gainRange[1].toFixed(1) })] : []),
            ].join("\n")}
          >
            <span className="mono tabular-nums text-fg/50">{formatMs(media.probe?.duration_ms ?? 0, { millis: false })}</span>
            <ArrowRight size={14} className="text-fg/40" aria-label={t("剪後")} />
            <span className="mono text-base font-medium tabular-nums text-fg">{formatMs(built.outMs, { millis: false })}</span>
            <span className="mono ml-auto flex items-center gap-1.5 text-xs tabular-nums text-fg/55">
              <Scissors size={14} aria-hidden />
              {d.cuts.length}
            </span>
          </div>
        )}
        {findings.length > 0 && (
          <div className="space-y-1.5" aria-label={t("輸出前檢查")}>
            {findings.map((f) => (
              <div key={f.id} className="flex items-start gap-2 text-xs leading-5">
                <span
                  aria-hidden
                  className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${
                    f.severity === "blocker" ? "bg-danger" : f.severity === "warning" ? "bg-warning" : "bg-fg/25"
                  }`}
                />
                <span className="min-w-0">
                  <span title={f.detail ? `${t(f.title)}\n${t(f.detail)}` : undefined} className={f.severity === "note" ? "text-fg/60" : "text-fg/85"}>{t(f.title)}</span>
                  {/*
                    聲音的問題光看文字沒有用 —— 「3 處波形打到滿刻度」要能直接跳過去聽，
                    不然使用者只能關掉對話框、自己在波形上找。
                  */}
                  {f.action === "listen" && f.atMs != null && (
                    <button
                      type="button"
                      title={t("去聽")}
                      className="mono ml-2 inline-flex items-center gap-1 text-[11px] tabular-nums text-fg/60 hover:text-fg"
                      onClick={() => {
                        seekSrc(Math.max(0, f.atMs! - 1500));
                        onClose();
                        // 本來就在播的話，跳過去會自己接著播
                        if (!usePlayback.getState().playing) togglePlayback();
                      }}
                    >
                      <Play size={12} aria-hidden />
                      {formatMs(toOut(d, f.atMs), { millis: false })}
                    </button>
                  )}
                  {(f.id === "qc-clipping" || f.id === "qc-dc") && repairFor(f.id) && (
                    alreadyRepaired(f.id === "qc-clipping" ? "clipping" : "dc_offset", repairFor(f.id), storedEffects) ? (
                      <span className="ml-1.5 text-[11px] text-success">{t("已加修復")}</span>
                    ) : (
                      <button type="button" className="ml-1.5 text-[11px] text-accent hover:underline" onClick={() => applyRepair(repairFor(f.id)!)} data-testid={`repair-${f.id}`}>
                        {t("一鍵修")}
                      </button>
                    )
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
        <>
        <Field
          label={t("輸出預設")}
          hint={active?.note ? t(active.note) : undefined}
        >
          <div className="flex gap-2">
            <Select
              value={active?.id ?? ""}
              disabled={busy}
              onChange={(e) => e.target.value && applyPreset(e.target.value)}
              className="flex-1"
            >
              {!active && <option value="">{t("自訂")}</option>}
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {t(p.label)}
                </option>
              ))}
            </Select>
            <Button
              variant="ghost"
              disabled={busy}
              title={t("把目前的格式 / 響度 / 逐段平衡 / 分軌存成一個預設")}
              onClick={async () => {
                const name = await uiPrompt(t("預設名稱"), { defaultValue: active ? "" : t("我的預設") });
                if (name == null) return;
                const next = saveUserPreset(userPresets, name, shape);
                if (next === userPresets) {
                  toast.error(t("名稱空白或跟內建的重複"));
                  return;
                }
                void useSettings.getState().save({ export_presets: next.map(toStored) });
                toast.success(t("已存成預設「{name}」", { name: name.trim() }));
              }}
            >
              {t("另存")}
            </Button>
            {active && !active.builtin && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  void useSettings.getState().save({ export_presets: removeUserPreset(userPresets, active.id).map(toStored) });
                  toast.info(t("已刪除預設「{name}」", { name: active.label }));
                }}
              >
                {t("刪除")}
              </Button>
            )}
          </div>
        </Field>
        <FormGrid>
          <Field label={t("格式")}>
            <Select value={format} onChange={(e) => setFormat(e.target.value as RenderFormat)} disabled={busy}>
              {RENDER_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {FORMATS[f].label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("目標響度")}>
            {/* 增益是手動的就照它輸出，選目標沒有用 */}
            <Select value={manual ? "" : String(target)} onChange={(e) => setTarget(Number(e.target.value))} disabled={busy || manual}>
              {manual ? (
                <option value="">{Number.isFinite(lufs) ? `${t("手動增益")}　${lufs.toFixed(1).replace("-", "−")}` : t("手動增益")}</option>
              ) : (
                LOUDNESS_TARGETS.map((x) => (
                  <option key={x.value} value={x.value}>
                    {t(x.label)}
                  </option>
                ))
              )}
            </Select>
          </Field>
        </FormGrid>
        </>
        <Field label={t("輸出檔案")}>
          <div className="flex gap-2">
            <Input value={outPath} onChange={(e) => setOutPath(e.target.value)} className="flex-1" spellCheck={false} disabled={busy} />
            <Button
              variant="ghost"
              disabled={busy}
              onClick={async () => {
                const p = await pickSaveFile(outPath, [{ name: format.toUpperCase(), extensions: [format] }]);
                if (p) setOutPath(p);
              }}
            >
              …
            </Button>
          </div>
        </Field>
        <>
        <label className="flex items-center gap-2" title={t("把忽大忽小的段落拉齊，再整體調到目標響度")}>
          <input type="checkbox" checked={leveling} onChange={(e) => setLeveling(e.target.checked)} disabled={busy} />
          {t("逐段音量平衡")}
        </label>
        <label className="flex items-center gap-2" title={t("到不了目標時寧可小聲一點，也不把尖峰壓下來")}>
          <input type="checkbox" checked={preserveDynamics} onChange={(e) => setPreserveDynamics(e.target.checked)} disabled={busy} />
          {t("不壓縮")}
        </label>
        <label className={`flex items-center gap-2 ${canSplit ? "" : "opacity-45"}`} title={stemNames.length ? stemNames.join("、") : t("只有一條軌有聲音，沒有東西可以分軌")}>
          <input type="checkbox" checked={stems && canSplit} onChange={(e) => setStems(e.target.checked)} disabled={busy || !canSplit} />
          {t("另存分軌")}
        </label>
        {!range && (
          <label className="flex items-center gap-2" title={t("把這一集每一刀剪了什麼、怎麼剪的整理成一個檔案，放在成品旁邊\n裡面有被剪掉的話，不要公開")}>
            <input
              type="checkbox"
              checked={keepNotes}
              onChange={(e) => {
                setKeepNotes(e.target.checked);
                rememberKeep(e.target.checked);
              }}
              disabled={busy}
              data-testid="keep-notes"
            />
            {t("存下這一集的剪輯經驗，供 AI 學習")}
          </label>
        )}
        </>
        {notes && (
          <div className="space-y-0.5 rounded-md bg-inset px-3 py-2 text-xs leading-5 text-fg/75" data-testid="cut-notes">
            {summaryLines(notes.notes).map((l) => (
              <div key={l.key}>{t(l.key, l.vars)}</div>
            ))}
            <button type="button" className="block max-w-full truncate text-left text-fg/50 underline-offset-2 hover:text-fg/80 hover:underline" title={notes.path} onClick={() => void api.openPath(notes.path)}>
              {notes.path.split(/[\\/]/).pop()}
            </button>
          </div>
        )}
        {stemStep && (
          <div className="text-xs text-fg/60">
            {t("分軌輸出 {i}/{n}：{label}", { i: stemStep.index + 1, n: stemStep.total, label: stemStep.label })}
          </div>
        )}
        {(busy || progress) && (
          <div className="space-y-1">
            <div className="text-xs text-fg/60">{progress ? `${STAGE[progress.stage]}${waiting ? "" : ` ${Math.round(progress.pct)}%`}` : t("準備中…")}</div>
            <div className="h-1.5 rounded-full bg-fg/10 overflow-hidden">
              {waiting ? (
                <div className="progress-track h-full">
                  <div className="progress-thumb" />
                </div>
              ) : (
                <div className="h-full bg-accent" style={{ width: `${progress ? progress.pct : 2}%` }} />
              )}
            </div>
          </div>
        )}
        {done && (
          <div title={done.ok ? done.out_path ?? undefined : undefined} className={`rounded-md border p-3 text-xs ${done.ok ? "border-fg/15 text-fg/80" : "border-danger/40 text-danger"}`}>
            {done.ok
              ? `${t("完成")}　${done.output_lufs?.toFixed(1) ?? "?"} LUFS · ${done.output_tp?.toFixed(1) ?? "?"} dBTP`
              : done.error}
          </div>
        )}
        {/*
          輸出完成之後**要講清楚有沒有打到目標**。原本只印一個數字，差了 1.3 LU 也
          長得跟達標一模一樣 —— 而最常見的沒打到又不是 bug，是來源太小聲、峰值太尖，
          被真實峰值上限擋住。不解釋的話使用者只會去改一個改不動的設定。
        */}
        {done?.ok && compliance && (
          <div
            className={`rounded-md border p-3 text-[11px] leading-relaxed ${
              compliance.level === "ok" ? "border-success/30 text-success/90" : compliance.level === "warn" ? "border-warning/30 text-warning/90" : "border-danger/40 text-danger"
            }`}
          >
            <div className="font-medium">{t(compliance.summary)}</div>
            <ul className="mt-1 space-y-0.5 text-fg/55">
              {compliance.checks.filter((c) => c.level !== "ok").map((c) => (
                <li key={c.label}>
                  {t(c.label)}：{c.detail}
                </li>
              ))}
            </ul>
            {miss && (
              <div className="mt-1.5 text-fg/70">
                <b>{t(miss.title)}</b>　{t(miss.detail)}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
