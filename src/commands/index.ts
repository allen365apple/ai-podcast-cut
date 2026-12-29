// 最後更新：2026-12-28 19:57（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：跟「聲音」面板重複的降噪、EQ、壓縮、響度對齊不再登記成效果
import { errMessage } from "../api";
import { toast } from "../ui";
import { installCommandReactivity } from "./guards";
import { registerCommands, setCommandHost } from "./registry";
import { CORE_COMMANDS } from "./core";
import { EFFECT_COMMANDS } from "./effectCommands";
import { CLIP_COMMANDS } from "./clipCommands";
import { SOUND_COMMANDS } from "./soundCommands";
import { registerEffectSpec } from "../effects/registry";
import { gainSpec } from "../effects/specs/gain";
import { peakNormalizeSpec } from "../effects/specs/normalize";
import { REPAIR_SPECS } from "../effects/specs/repair";
import { TONE_SPECS } from "../effects/specs/tone";

/** 整集的降噪、EQ、壓縮器在「聲音」面板，「效果」這邊不重複（響度對齊也是：逐段平衡在做同一件事）。 */
const IN_SOUND = new Set(["repair.denoise", "effect.eq", "effect.compressor"]);

/**
 * 把所有指令登記進註冊表。App 掛載時呼叫一次；熱更新重跑也沒關係（upsert）。
 */
export function installCommands(): () => void {
  setCommandHost({ info: toast.info, error: toast.error, errMessage });
  const all = [
    ...CORE_COMMANDS,
    ...EFFECT_COMMANDS,
    // 選取區間單獨匯入（把音檔放進選的這一段）
    ...CLIP_COMMANDS,
    ...SOUND_COMMANDS,
    ...registerEffectSpec(gainSpec),
    ...registerEffectSpec(peakNormalizeSpec),
    // 修復類（範圍濾波：降噪 / 去爆音 / 去削波 / 去嗡聲 / DC）—— 輸出時 Rust punch-in
    ...REPAIR_SPECS.filter((s) => !IN_SOUND.has(s.id)).flatMap((s) => registerEffectSpec(s)),
    // 音色 / 動態 / 空間 / 時間（EQ / 壓縮 / 回音 / 殘響 / 反轉 / 變調）
    ...TONE_SPECS.filter((s) => !IN_SOUND.has(s.id)).flatMap((s) => registerEffectSpec(s)),
  ];
  registerCommands(all);
  return installCommandReactivity();
}

export { runCommand, command, commandsIn, useEnabled, useCommandTick } from "./registry";
export type { Command, CommandGroup, Enabled, Surface } from "./types";
