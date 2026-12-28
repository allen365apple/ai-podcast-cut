// 最後更新：2026-12-28 19:57（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：噪音樣本的指令不再露出（這一段的降噪收起來了）
import { Fingerprint, TrendingDown, TrendingUp, VolumeX } from "lucide-react";
import { makeNoisePrint } from "../analysis/levels";
import { t } from "../i18n";
import { useNoisePrint } from "../store/noisePrint";
import { useTranscript } from "../store/transcript";
import { fadeSelected, muteSelected, selectedSource } from "../timeline/actions";
import { toast } from "../ui";
import { activeId, needsSelection, needsVoice } from "./guards";
import { OK } from "./registry";
import type { Command } from "./types";

/**
 * 沒有參數的效果 / 修復類指令（靜音、淡入淡出）。
 * 有參數的（增益…）寫成 effects/specs 的 EffectSpec，由 registerEffectSpec 產生指令。
 */

export const EFFECT_COMMANDS: Command[] = [
  {
    id: "effect.mute",
    title: "靜音",
    group: "effect",
    section: "音量",
    icon: VolumeX,
    shortcuts: ["Shift+Delete", "Shift+Backspace"],
    surfaces: ["menu", "palette", "context"],
    enabled: needsSelection,
    run: () => void muteSelected(),
  },
  {
    id: "effect.fadeIn",
    title: "淡入",
    group: "effect",
    section: "淡入淡出",
    icon: TrendingUp,
    surfaces: ["menu", "palette", "context"],
    enabled: needsSelection,
    run: () => void fadeSelected("in"),
  },
  {
    id: "effect.fadeOut",
    title: "淡出",
    group: "effect",
    section: "淡入淡出",
    icon: TrendingDown,
    surfaces: ["menu", "palette", "context"],
    enabled: needsSelection,
    run: () => void fadeSelected("out"),
  },
  {
    id: "effect.fadeBoth",
    title: "淡入淡出",
    group: "effect",
    section: "淡入淡出",
    icon: TrendingUp,
    surfaces: ["menu", "palette", "context", "simple"],
    simple: true,
    simpleLabel: "淡入淡出",
    simpleHint: "開頭慢慢變大聲、結尾慢慢變小聲",
    enabled: needsSelection,
    run: () => void fadeSelected("both"),
  },
  {
    id: "repair.noisePrint",
    title: "把這段當噪音樣本",
    group: "repair",
    section: "噪音",
    icon: Fingerprint,
    // 只有「這一段的降噪」會用到樣本；那個功能收起來了（整集降噪在「聲音」），這條跟著不露出
    surfaces: [],
    keywords: ["noise print", "noise sample", "profile"],
    enabled: () => {
      const s = needsVoice();
      if (!s.ok) return s;
      const id = activeId();
      return id && useTranscript.getState().local[id] ? OK : { ok: false, why: "還沒有波形分析，量不到底噪" };
    },
    run: () => {
      const id = activeId();
      const sel = selectedSource()[0];
      if (!id || !sel) return;
      const r = makeNoisePrint(useTranscript.getState().local[id] ?? null, sel.startMs, sel.endMs);
      if ("error" in r) {
        toast.info(t(r.error));
        return;
      }
      useNoisePrint.getState().set(id, r.print);
      toast.success(t("噪音樣本：{db} dBFS（{len} 秒）。之後的降噪會以它為準。", { db: r.print.floorDb.toFixed(1), len: ((sel.endMs - sel.startMs) / 1000).toFixed(1) }));
    },
  },
];
