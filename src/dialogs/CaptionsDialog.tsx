// 最後更新：2026-12-31 03:23（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：可以先選好格式打開
import { useMemo, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { Captions, ClipboardCopy, Save } from "lucide-react";
import {
  buildCues,
  CAPTION_EXT,
  renderCaptions,
  type CaptionFormat,
} from "../analysis/captions";
import { api, errMessage } from "../api";
import { useT } from "../i18n";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { useDerived } from "../tracks/current";
import { Button, EmptyState, Modal, Segmented, Hint } from "../ui/index";
import { toast } from "../ui";

const FORMATS: { id: CaptionFormat; label: string; hint: string }[] = [
  { id: "srt", label: "SRT", hint: "YouTube / 多數播放器" },
  { id: "vtt", label: "WebVTT", hint: "網頁播放器 / HTML5" },
  { id: "md", label: "Markdown", hint: "部落格 / 節目筆記" },
  { id: "txt", label: "純文字", hint: "只有內容" },
];

/**
 * 字幕與逐字稿匯出。
 *
 * **這裡真正難的不是格式，是時間。** 逐字稿在來源時間軸上，字幕要的是成品時間 ——
 * 剪掉 20 個贅字之後，來源 12:30 那句話在成品裡是 12:11，剪愈多錯愈遠而且錯得很
 * 安靜（字幕會整份慢慢飄掉，愈後面愈離譜）。被剪掉的字**整個不出現**（不是往前挪，是根本沒說過）。
 *
 * 邏輯全在 `analysis/captions.ts`，這裡只負責選格式、預覽、存檔。
 */
export default function CaptionsDialog({ mediaId, format: first = "srt", onClose }: { mediaId: string | null; format?: CaptionFormat; onClose: () => void }) {
  const t = useT();
  const media = useProject((s) => s.media.find((m) => m.id === mediaId) ?? null);
  const transcript = useTranscript((s) => (mediaId ? s.byMedia[mediaId] : undefined));
  const { keeps } = useDerived(mediaId);
  const [format, setFormat] = useState<CaptionFormat>(first);

  const cues = useMemo(() => (transcript ? buildCues({ words: transcript.words, sentences: transcript.sentences, keeps }) : []), [transcript, keeps]);
  const text = useMemo(() => renderCaptions(cues, format), [cues, format]);

  const outMs = cues.length ? cues[cues.length - 1].endMs : 0;

  const saveAs = async () => {
    if (!text.trim()) return;
    const base = (media?.name ?? "captions").replace(/\.[^.]+$/, "");
    const ext = CAPTION_EXT[format];
    const path = await save({ defaultPath: `${base}.${ext}`, filters: [{ name: format.toUpperCase(), extensions: [ext] }] }).catch(() => null);
    if (!path) return;
    try {
      await api.writeTextFile(path, text);
      toast.success(t("已存成 {p}", { p: path }));
    } catch (e) {
      toast.error(errMessage(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t("字幕與逐字稿")}
      icon={Captions}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>{t("關閉")}</Button>
          <Button
            icon={ClipboardCopy}
            disabled={!text.trim()}
            onClick={() => {
              void navigator.clipboard.writeText(text);
              toast.success(t("已複製"));
            }}
          >
            {t("複製")}
          </Button>
          <Button variant="primary" icon={Save} disabled={!text.trim()} onClick={() => void saveAs()}>
            {t("存檔")}
          </Button>
        </>
      }
    >
      {!transcript ? (
        <EmptyState icon={Captions} title={t("還沒有逐字稿")} hint={t("先分析這個音檔，字幕才有內容可以產。")} />
      ) : cues.length === 0 ? (
        <EmptyState icon={Captions} title={t("沒有可以匯出的內容")} hint={t("整份逐字稿都落在被剪掉的區間裡。")} />
      ) : (
        <div className="space-y-3 text-sm">
          <Hint inTitle text={t("時間戳是**成品**時間，不是逐字稿的時間 —— 被剪掉的字整個不會出現，後面的字幕跟著往前挪。所以字幕不會愈到後面愈飄。")} />
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              value={format}
              onChange={(v) => setFormat(v as CaptionFormat)}
              options={FORMATS.map((f) => ({ value: f.id, label: t(f.label) }))}
            />
            <span className="text-[11px] text-fg/40">{t(FORMATS.find((f) => f.id === format)?.hint ?? "")}</span>
          </div>
          <div className="mono text-[11px] tabular-nums text-fg/40">
            {t("{n} 則 · 到 {t} 為止", { n: cues.length, t: `${Math.floor(outMs / 60000)}:${String(Math.floor((outMs % 60000) / 1000)).padStart(2, "0")}` })}
          </div>
          <pre className="mono max-h-[45vh] overflow-auto whitespace-pre-wrap break-all rounded-md bg-inset p-3 text-[11px] leading-5 text-fg/70">
            {text.slice(0, 8000)}
            {text.length > 8000 ? `\n…（預覽只到前 8000 字，存檔是完整的）` : ""}
          </pre>
        </div>
      )}
    </Modal>
  );
}
