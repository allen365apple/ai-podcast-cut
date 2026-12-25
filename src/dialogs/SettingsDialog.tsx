// 最後更新：2026-12-26 00:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：拿掉 AI 判讀、提示詞與激進度
import { LOUDNESS_TARGETS } from "../analysis/exportPresets";
import { useEffect, useRef, useState } from "react";
import { BookMarked, Cog } from "lucide-react";
import { api, errMessage, type AppSettings, type AsrModelSpec } from "../api";
import { Button, Field, FormGrid, Input, Modal, Select } from "../ui/index";
import { pickDirectory, pickOpenFile, toast } from "../ui";
import { useT } from "../i18n";
import { ffmpegSourceLabel } from "../ffmpegSource";
import { useUi, type Density } from "../store/ui";
import { useSettings } from "../store/settings";
import { parseHotwords } from "../analysis/hotwords";
import { formatMb, formatSpeed } from "../analysis/asrFit";
import HotwordsDialog from "./HotwordsDialog";
import LocalAsrSetup from "./LocalAsrSetup";
import AiBackendSettings from "./AiBackendSettings";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="text-[11px] text-fg/45">{title}</div>
      <div className="min-w-0 overflow-x-hidden rounded-md border border-fg/10 p-3 space-y-3">{children}</div>
    </div>
  );
}

export type SettingsFocus = "asr" | "ffmpeg" | null;

export default function SettingsDialog({
  focus = null,
  onClose,
}: {
  focus?: SettingsFocus;
  onClose: () => void;
}) {
  // 由 DialogHost 掛載：掛著就是開著
  const open = true;
  const t = useT();
  // v0.110 拿掉金鑰欄之後這裡改指本機辨識那一段（第一次用的人被導過來的地方）
  const asrSectionRef = useRef<HTMLDivElement>(null);
  const ffmpegInputRef = useRef<HTMLInputElement>(null);
  const [hotwordsOpen, setHotwordsOpen] = useState(false);
  const [highlight, setHighlight] = useState<SettingsFocus>(null);

  // 從 banner / 流程列 / 狀態列進來：等 modal 進場後捲到該欄位、聚焦並高亮 1.5 秒
  useEffect(() => {
    if (!open || !focus) return;
    const el = focus === "asr" ? asrSectionRef.current : ffmpegInputRef.current;
    const id = window.setTimeout(() => {
      el?.scrollIntoView({ block: "center" });
      el?.focus();
      setHighlight(focus);
    }, 200);
    const off = window.setTimeout(() => setHighlight(null), 1900);
    return () => {
      window.clearTimeout(id);
      window.clearTimeout(off);
    };
  }, [open, focus]);
  const s = useSettings((x) => x.s);
  const save = useSettings((x) => x.save);
  const ffmpeg = useSettings((x) => x.ffmpeg);
  const probeAll = useSettings((x) => x.probeAll);
  const density = useUi((x) => x.density);
  const setDensity = useUi((x) => x.setDensity);

  const [draft, setDraft] = useState<AppSettings>(s);
  const [busy, setBusy] = useState<string | null>(null);
  const [asrModels, setAsrModels] = useState<AsrModelSpec[]>([]);
  useEffect(() => {
    void api.localAsrModels().then(setAsrModels).catch(() => {});
  }, []);

  useEffect(() => {
    if (open) setDraft(s);
  }, [open, s]);

  const patch = (p: Partial<AppSettings>) => setDraft((d) => ({ ...d, ...p }));
  const commit = async (p: Partial<AppSettings>) => {
    patch(p);
    await save(p);
  };


  const detectFfmpeg = async () => {
    setBusy("ffmpeg");
    try {
      await save({ ffmpeg_path: draft.ffmpeg_path?.trim() || null });
      const r = await api.ffmpegDetect(draft.ffmpeg_path?.trim() || null);
      await probeAll();
      if (r.found) toast.success(`ffmpeg ${r.version}（${r.source}）`);
      else toast.error(t("找不到 ffmpeg"));
    } catch (e) {
      toast.error(errMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const hotwords = parseHotwords(draft.hotwords);
  const hotwordCount = hotwords.length;
  const hotwordPreview = hotwords.slice(0, 4).join("、") + (hotwordCount > 4 ? "…" : "");

  return (
    <>
    <Modal
      open={open}
      onClose={onClose}
      title={t("設定")}
      icon={Cog}
      size="md"
      footer={
        <Button variant="primary" onClick={onClose}>
          {t("關閉")}
        </Button>
      }
    >
      <div className="space-y-4">
        <Section title={t("逐字稿（辨識）")}>
          <FormGrid>
            <div ref={asrSectionRef} tabIndex={-1} className="min-w-0 outline-none">
              <LocalAsrSetup />
            </div>
            <Field label={t("辨識語言")}>
              <Select value={draft.asr_language} onChange={(e) => void commit({ asr_language: e.target.value })}>
                <option value="zh">中文（zh/en 混講）</option>
                <option value="en">English</option>
                <option value="ja">日本語</option>
                <option value="auto">auto</option>
              </Select>
            </Field>
            <Field
              label={t("辨識模型")}
              hint={
                t("顯存是 int8 的估計值（這個 App 就是用 int8 跑的）。auto 會依你的顯示卡自己挑。")
              }
            >
              <Select value={draft.asr_model} onChange={(e) => void commit({ asr_model: e.target.value })}>
                <option value="auto">auto（依 VRAM 選）</option>
                {asrModels.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name}（{t("顯存")} {formatMb(m.vram_int8_mb)}{"，"}{formatSpeed(m.speed_x)}）
                  </option>
                ))}
              </Select>
            </Field>
          </FormGrid>
          <Field label={t("領域詞")} hint={t("人名、產品名、術語：讓辨識器聽得對")}>
            <div className="flex items-center gap-2">
              <span className="flex-1 truncate text-[12px] text-fg/55" title={draft.hotwords}>
                {hotwordCount ? t("{n} 個詞：{list}", { n: hotwordCount, list: hotwordPreview }) : t("還沒有領域詞")}
              </span>
              <Button variant="ghost" icon={BookMarked} onClick={() => setHotwordsOpen(true)}>
                {t("維護")}
              </Button>
            </div>
          </Field>
        </Section>

        <Section title={t("AI")}>
          <AiBackendSettings draft={draft} patch={patch} commit={commit} />
          {(draft.agent_backend || "claude") === "codex" && (
            <div className="rounded-md border border-fg/10 px-3 py-2 text-[11px] text-fg/60 space-y-1">
              <div>{t("codex 走 `codex exec --output-schema`。模型請在 codex 自己的設定裡指定（$CODEX_HOME/config.toml 的 model）。")}</div>
              <div className="text-warning">{t("沒裝的話：npm i -g @openai/codex，然後執行 codex login。")}</div>
            </div>
          )}
          <Field label={t("Claude 模型（claude CLI --model）")} hint={t("只有 claude 後端吃這個；API 後端的模型在上面的 API 後端設定裡填。")}>
            <Select value={draft.claude_model || "sonnet"} onChange={(e) => void commit({ claude_model: e.target.value })}>
              <option value="opus">opus</option>
              <option value="sonnet">sonnet</option>
              <option value="haiku">haiku</option>
            </Select>
          </Field>
        </Section>

        <Section title={t("音訊工具")}>
          <Field
            label="ffmpeg"
            hint={
              ffmpeg?.found
                ? `${ffmpeg.version} · ${ffmpegSourceLabel(ffmpeg.source)} · ${ffmpeg.ffmpeg_path}`
                : t("找不到 ffmpeg；請安裝或指定 ffmpeg.exe / 其所在資料夾")
            }
          >
            <div className="flex gap-2">
              <Input
                ref={ffmpegInputRef}
                value={draft.ffmpeg_path ?? ""}
                onChange={(e) => patch({ ffmpeg_path: e.target.value })}
                placeholder={t("留空＝自動偵測（PATH）")}
                className={`flex-1 transition-shadow ${highlight === "ffmpeg" ? "ring-2 ring-accent" : ""}`}
                spellCheck={false}
              />
              <Button
                variant="ghost"
                onClick={async () => {
                  const p = await pickOpenFile([{ name: "ffmpeg", extensions: ["exe", "*"] }]);
                  if (p) patch({ ffmpeg_path: p });
                }}
              >
                …
              </Button>
              <Button onClick={() => void detectFfmpeg()} loading={busy === "ffmpeg"}>
                {t("偵測")}
              </Button>
            </div>
          </Field>
        </Section>

        <Section title={t("輸出")}>
          <FormGrid>
            <Field label={t("輸出資料夾")} hint={t("留空＝與來源同資料夾")}>
              <div className="flex gap-2">
                <Input value={draft.output_dir ?? ""} readOnly className="flex-1" />
                <Button
                  variant="ghost"
                  onClick={async () => {
                    const d = await pickDirectory();
                    if (d) void commit({ output_dir: d });
                  }}
                >
                  {t("選擇資料夾")}
                </Button>
                {draft.output_dir && (
                  <Button variant="ghost" onClick={() => void commit({ output_dir: null })}>
                    {t("清除")}
                  </Button>
                )}
              </div>
            </Field>
            <Field label={t("目標響度（LUFS）")}>
              <Select value={String(draft.target_lufs)} onChange={(e) => void commit({ target_lufs: Number(e.target.value) })}>
                {LOUDNESS_TARGETS.map((x) => (
                  <option key={x.value} value={x.value}>
                    {t(x.label)}
                  </option>
                ))}
              </Select>
            </Field>
          </FormGrid>
        </Section>
        <Section title={t("外觀")}>
          <Field label={t("介面密度")} hint={t("大螢幕用「寬鬆」讀起來比較不吃力；筆電用「緊湊」可以多看到幾列")}>
            <Select value={density} onChange={(e) => setDensity(e.target.value as Density)}>
              <option value="compact">{t("緊湊")}</option>
              <option value="normal">{t("標準")}</option>
              <option value="comfortable">{t("寬鬆")}</option>
            </Select>
          </Field>
        </Section>
      </div>
    </Modal>
    {hotwordsOpen && <HotwordsDialog onClose={() => setHotwordsOpen(false)} />}
    </>
  );
}
