// 最後更新：2026-12-28 21:17（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：章節與聲音／效果改用同一套可拖曳停靠的外框
import { RotateCcw, WandSparkles } from "lucide-react";
import EffectPanel from "../../effects/panel/EffectPanel";
import { useT } from "../../i18n";
import { DockFrame, DockHeader } from "../../shell/DockPanel";
import type { Dock } from "../../store/dock";
import { useEdits } from "../../store/edits";
import { useProject } from "../../store/project";
import { useSound } from "../../store/sound";
import { useSoundPanel } from "../../store/soundPanel";
import { Button, IconButton, Segmented } from "../../ui/index";
import { LIMITS, START, type SoundSpec } from "../spec";
import { autoSound, clearSound, regrab, tune, tuneComp, tuneDenoise } from "../tune";
import CompGraph from "./CompGraph";
import { Module, Row } from "./controls";
import EqGraph from "./EqGraph";
import Loudness, { Leveling } from "./Loudness";

const SIZING = { storageKey: "aicut:soundW", initial: 320, min: 288, max: 460 };
const close = () => useSoundPanel.getState().toggle();

/** 「聲音」或「效果」其中一頁。預設在畫面最右邊，可以拖到別的地方停，或浮著。 */
export default function SoundPanel({ at }: { at: Dock }) {
  const t = useT();
  const tab = useSoundPanel((s) => s.tab);
  const mediaId = useProject((s) => s.activeMediaId);
  if (!mediaId) return null;
  const title = tab === "effect" ? t("效果") : t("聲音");
  return (
    <DockFrame id="tools" at={at} sizing={SIZING} label={title} testid={tab === "effect" ? "effects" : "sound"}>
      {tab === "effect" ? (
        <>
          <DockHeader id="tools" title={title} onClose={close} />
          <EffectPanel mediaId={mediaId} />
        </>
      ) : (
        <Panel mediaId={mediaId} />
      )}
    </DockFrame>
  );
}

function Panel({ mediaId }: { mediaId: string }) {
  const t = useT();
  const saved = useEdits((s) => s.sounds[mediaId] ?? null);
  const { dry, broken, listening } = useSound();
  const spec: SoundSpec = saved ?? START;
  const { denoise, comp, eq } = spec;
  const toggle = (key: "denoise" | "comp" | "eq", label: string) => (on: boolean) => {
    regrab();
    tune(label, (s) => ({ ...s, [key]: { ...s[key], on } }));
  };

  return (
    <>
      <DockHeader id="tools" title={t("聲音")} onClose={close}>
        <IconButton icon={RotateCcw} label={t("全部關掉，增益回到自動")} iconSize={14} disabled={!saved} onClick={clearSound} />
      </DockHeader>
      <div className="flex shrink-0 items-center gap-2 px-3 py-2.5">
        <Button variant={saved ? "secondary" : "primary"} icon={WandSparkles} loading={listening} onClick={() => void autoSound()} title={t("不知道怎麼調就先按\n聽完整集，自動設好下面四項")} className="flex-1" data-testid="sound-auto">
          {t("自動調整")}
        </Button>
        {saved && (
          <Segmented
            size="sm"
            ariaLabel={t("比較")}
            value={dry ? "dry" : "wet"}
            onChange={(v) => useSound.setState({ dry: v === "dry" })}
            options={[
              { value: "dry", label: t("處理前") },
              { value: "wet", label: t("處理後") },
            ]}
          />
        )}
      </div>
      {broken && (
        <p className="px-3 pb-2 text-xs text-danger" title={broken}>
          {t("聲音處理載不進來，請重新整理頁面")}
        </p>
      )}
      <div className={`min-h-0 overflow-y-auto transition-opacity ${dry ? "opacity-50" : ""}`}>
        <Module id="denoise" title={t("降噪")} tip={t("背景一直有冷氣、電扇聲時開\n壓低底噪，人聲更乾淨")} on={denoise.on} onToggle={toggle("denoise", "降噪")}>
          <Row label={t("雜音")} tip={t("冷氣、電扇、底噪壓低多少")} value={denoise.db} range={LIMITS.denoise} unit="dB" home={START.denoise.db} onChange={(db) => tuneDenoise("雜音", { db })} />
          <Row label={t("低頻")} tip={t("這個頻率以下的隆隆聲切掉\n0 是不切")} value={denoise.rumbleHz} range={LIMITS.rumble} unit="Hz" home={START.denoise.rumbleHz} onChange={(rumbleHz) => tuneDenoise("低頻", { rumbleHz })} />
          <Row label={t("齒音")} tip={t("刺耳的「嘶」「此」壓低多少")} value={Math.round(denoise.deess * 100)} range={[0, 100, 5]} unit="%" home={30} onChange={(v) => tuneDenoise("齒音", { deess: v / 100 })} />
        </Module>
        <Module id="comp" title={t("壓縮器")} tip={t("聲音忽大忽小時開\n太大聲的壓小，音量才穩；變小聲的由「補償」補回")} on={comp.on} onToggle={toggle("comp", "壓縮器")}>
          <div className="flex gap-3">
            <CompGraph comp={comp} />
            <div className="min-w-0 flex-1">
              <Row tight label={t("臨界值")} tip={t("超過這個音量才開始壓\n抓比平穩的段落低 2 dB")} value={comp.threshold} range={LIMITS.threshold} digits={1} unit="dB" home={START.comp.threshold} onChange={(threshold) => tuneComp("臨界值", { threshold })} />
              <Row tight label={t("比率")} tip={t("忽大忽小用 4，平穩用 2")} value={comp.ratio} range={LIMITS.ratio} digits={1} unit=": 1" home={START.comp.ratio} onChange={(ratio) => tuneComp("比率", { ratio })} />
              <Row tight label={t("啟動")} tip={t("變大聲之後多久壓下來\n8 到 20 毫秒")} value={comp.attackMs} range={LIMITS.attack} unit="ms" home={START.comp.attackMs} onChange={(attackMs) => tuneComp("啟動", { attackMs })} />
              <Row tight label={t("釋放")} tip={t("變小聲之後多久放開\n300 到 1000 毫秒")} value={comp.releaseMs} range={LIMITS.release} unit="ms" home={START.comp.releaseMs} onChange={(releaseMs) => tuneComp("釋放", { releaseMs })} />
            </div>
          </div>
        </Module>
        <Module id="eq" title="EQ" tip={t("聲音悶、不夠清楚時開\n悶就降低音，不清楚就加高音")} on={eq.on} onToggle={toggle("eq", "EQ")}>
          <EqGraph spec={spec} />
        </Module>
      </div>
      {/* 輸出前一定要看的就是這塊：視窗矮的時候捲上面的，它留在原地 */}
      <div className={`shrink-0 pb-1.5 transition-opacity ${dry ? "opacity-50" : ""}`}>
        <Module id="loudness" title={t("響度")} tip={t("輸出前確認\n整集多大聲；選平台的目標，補償自動補到位")} on side={<Leveling />}>
          <Loudness mediaId={mediaId} />
        </Module>
      </div>
    </>
  );
}
