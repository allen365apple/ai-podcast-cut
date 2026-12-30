// 最後更新：2026-12-31 03:23（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：可以帶著先設好的選項打開
import { useState } from "react";
import { Music } from "lucide-react";
import { AUDIO_EXTENSIONS } from "../brand";
import { placeBed } from "../analysis/bedPlacement";
import { errMessage } from "../api";
import { withUndoToast } from "../commands/undoToast";
import { useT } from "../i18n";
import type { MusicDraft } from "../store/dialogs";
import { useProject } from "../store/project";
import { placeAudio } from "../timeline/actions";
import { useDerived } from "../tracks/current";
import { mainOf, trackEnd } from "../tracks/model";
import { Button, Field, Modal, Segmented, Hint } from "../ui/index";
import { pickOpenFile, toast } from "../ui";
import { formatMs } from "../time";

type Where = "intro" | "outro";

/** 音樂的淡入、淡出。 */
const FADE_MS = 2000;

/** 加片頭 / 片尾音樂：選一個音樂檔 → 放到開頭或結尾的配樂軌 → 講話時自動變小聲。 */
export default function IntroOutroDialog({ mediaId, draft, onClose }: { mediaId: string; draft?: MusicDraft; onClose: () => void }) {
  const t = useT();
  const media = useProject((s) => s.media);
  const main = media.find((m) => m.id === mediaId) ?? null;
  const beds = media.filter((m) => m.id !== mediaId && m.probe);
  const [bedId, setBedId] = useState<string>(draft?.media ?? beds[0]?.id ?? "");
  const [where, setWhere] = useState<Where>(draft?.where ?? "intro");
  const [gainDb, setGainDb] = useState(draft?.gainDb ?? -12);
  const [duck, setDuck] = useState(draft?.duck ?? true);
  const [busy, setBusy] = useState(false);
  const bed = media.find((m) => m.id === bedId) ?? null;

  const pickBed = async () => {
    const p = await pickOpenFile([{ name: t("音訊"), extensions: AUDIO_EXTENSIONS }]);
    if (!p) return;
    setBusy(true);
    try {
      setBedId(await useProject.getState().openMedia(p, { activate: false }));
    } catch (e) {
      toast.error(errMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const outLen = trackEnd(mainOf(useDerived(mediaId).tl));
  const place = bed?.probe ? placeBed(where, bed.probe.duration_ms, outLen) : null;

  const apply = async () => {
    if (!bed?.probe || !main || !place) return;
    const outMs = Math.round(bed.probe.duration_ms);
    const fade = Math.min(FADE_MS, Math.floor(outMs / 3));
    await withUndoToast(where === "intro" ? t("已加上片頭音樂") : t("已加上片尾音樂"), () =>
      placeAudio(mediaId, { mediaId: bed.id, inMs: 0, outMs, startMs: Math.round(place.outStartMs), gainDb, fadeInMs: fade, fadeOutMs: fade }, { name: t("配樂"), duck }),
    );
    onClose();
  };

  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title={t("加片頭 / 片尾音樂")}
      icon={Music}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("取消")}
          </Button>
          <Button variant="primary" onClick={() => void apply()} disabled={busy || !bed?.probe} data-testid="introoutro-apply">
            {t("放上去")}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="text-fg/70">{t("選一個音樂檔，放到開頭或結尾。講話的時候音樂會自動變小聲。")}</div>
        {place && (
          // 按下去**之前**就講清楚會放在哪 —— 尤其是「音樂比節目長」那一種：
          // 片尾的起點會被夾到 0，使用者要的是片尾，拿到的是一整集的墊樂。
          <div className={`rounded-sm px-2 py-1.5 text-xs ${place.longerThanEpisode ? "bg-warning/15 text-warning" : "bg-inset/60 text-fg/60"}`}>
            <div className="tabular-nums">
              {t("會放在成品的 {from} – {to}（節目長 {len}）", {
                from: formatMs(place.outStartMs, { millis: false }),
                to: formatMs(place.outEndMs, { millis: false }),
                len: formatMs(outLen, { millis: false }),
              })}
            </div>
            {place.longerThanEpisode && <div className="mt-0.5">{t("這個音樂比節目還長，會從頭蓋到尾。想要真的當片尾的話，換一段短一點的。")}</div>}
            {!place.longerThanEpisode && place.extendsOutputMs > 0 && (
              <div className="mt-0.5">{t("成品會因此變長 {ms}", { ms: formatMs(place.extendsOutputMs, { millis: false }) })}</div>
            )}
          </div>
        )}
        <Field label={t("音樂檔")}>
          <div className="flex gap-2 items-center">
            <select value={bedId} onChange={(e) => setBedId(e.target.value)} className="flex-1 h-8 rounded-sm bg-inset border border-fg/10 text-sm px-2" disabled={busy}>
              {!beds.length && <option value="">{t("還沒有音樂檔")}</option>}
              {beds.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <Button variant="secondary" onClick={() => void pickBed()} disabled={busy}>
              {t("選音樂檔…")}
            </Button>
          </div>
        </Field>
        <Field label={t("放在哪裡")}>
          <Segmented<Where>
            value={where}
            onChange={setWhere}
            options={[
              { value: "intro", label: t("片頭") },
              { value: "outro", label: t("片尾") },
            ]}
          />
        </Field>
        <Field label={`${t("音量")}　${gainDb} dB`} hint={t("−12 dB 是聽得到但不搶戲的位置")}>
          <input type="range" min={-30} max={0} step={1} value={gainDb} onChange={(e) => setGainDb(Number(e.target.value))} className="w-full" />
        </Field>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={duck} onChange={(e) => setDuck(e.target.checked)} />
          <span>
            {t("自動在講話時變小聲")}
            <Hint text={t("人聲開口前先壓下去、講完再回來")} />
          </span>
        </label>
      </div>
    </Modal>
  );
}
