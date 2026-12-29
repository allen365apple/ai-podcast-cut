// 最後更新：2026-12-29 17:35（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：自動調整進行到哪一步的小視窗
import { Check, WandSparkles } from "lucide-react";
import { useT } from "../../i18n";
import { useSound } from "../../store/sound";
import { Button, Icon, Modal, Spinner } from "../../ui/index";
import { stopAuto } from "../tune";

/** 跟 tune.ts 的 autoSound 一步對一步。 */
const STEPS = ["讀錄音，量底噪", "聽整集說話的聲音", "算每一項要調多少", "對準目標響度"];

/** 自動調整要跑一陣子：做到哪一步就打勾到哪一步。套用之前關掉就是不調了。 */
export default function AutoSteps() {
  const t = useT();
  const step = useSound((s) => s.step);
  if (step === null) return null;
  const applied = step >= STEPS.length - 1;
  return (
    <Modal onClose={stopAuto} size="sm" dismissOnBackdrop={false} className="!w-[320px]" footer={<Button onClick={stopAuto}>{applied ? t("關閉") : t("取消")}</Button>}>
      <div data-testid="auto-steps" data-step={step}>
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <Icon icon={WandSparkles} size={16} className="text-accent" />
          {t("自動調整")}
        </h2>
        <ol className="mt-4 space-y-3" aria-live="polite">
          {STEPS.map((x, i) => (
            <li key={x} aria-current={i === step ? "step" : undefined} className={`flex items-center gap-2.5 text-sm transition-colors ${i === step ? "text-fg" : i < step ? "text-fg/60" : "text-fg/35"}`}>
              <span className="grid h-4 w-4 shrink-0 place-items-center">
                {i < step ? <Icon icon={Check} size={16} className="text-success" /> : i === step ? <Spinner size={16} className="text-accent" /> : <span className="h-1.5 w-1.5 rounded-full bg-fg/25" />}
              </span>
              {t(x)}
            </li>
          ))}
        </ol>
      </div>
    </Modal>
  );
}
