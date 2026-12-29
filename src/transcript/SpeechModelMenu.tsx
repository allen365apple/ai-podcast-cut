// 最後更新：2026-12-26 07:02（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：在「語音辨識」旁邊選模型；設定裡跟其他欄位對齊
// 選語音模型的小選單：放在「語音辨識」旁邊，設定裡也是同一個。
import { useEffect, useState } from "react";
import { ChevronDown, Download, FolderOpen } from "lucide-react";
import type { SpeechModel } from "../api";
import { useT } from "../i18n";
import { activeModel, sizeText, useSpeech } from "../store/speech";
import { Button } from "../ui/index";
import MenuPanel, { type MenuItem } from "../ui/MenuPanel";

const NOTE: Record<string, string> = {
  "large-v3": "最準",
  "large-v3-turbo": "快很多，準度接近 large-v3",
  medium: "比 large 小一號",
  small: "最快，中文比較容易聽錯",
};

export default function SpeechModelMenu({ variant = "ghost" }: { variant?: "ghost" | "secondary" }) {
  const t = useT();
  const models = useSpeech((s) => s.models);
  const refresh = useSpeech((s) => s.refresh);
  const choose = useSpeech((s) => s.choose);
  const pickFolder = useSpeech((s) => s.pickFolder);
  const [at, setAt] = useState<DOMRect | null>(null);
  useEffect(() => void refresh(), [refresh]);

  const active = activeModel(models);
  const row = (m: SpeechModel): MenuItem => ({
    label: m.name,
    icon: m.path ? undefined : Download,
    checked: m === active || undefined,
    shortcut: m.partial_mb ? `${sizeText(m.partial_mb)} / ${sizeText(m.size_mb)}` : sizeText(m.size_mb),
    title: [NOTE[m.name] && t(NOTE[m.name]), m.path ? `${t("在這台電腦裡")}\n${m.path}` : t("按下辨識時才下載")].filter(Boolean).join("\n"),
    onClick: () => void choose(m),
  });
  const items = (): MenuItem[] => {
    if (!models) return [];
    const here = models.rows.filter((m) => m.path);
    const there = models.rows.filter((m) => !m.path);
    return [
      ...here.map(row),
      ...(here.length && there.length ? [{ separator: true }] : []),
      ...there.map(row),
      { separator: true },
      { label: t("選擇資料夾…"), icon: FolderOpen, title: t("已經有 faster-whisper 格式的模型，直接用那個資料夾"), onClick: () => void pickFolder() },
      ...(models.foreign.length ? [{ label: t("另外 {n} 個格式不同，用不到", { n: models.foreign.length }), muted: true, title: models.foreign.join("\n") } as MenuItem] : []),
    ];
  };

  return (
    <>
      <Button
        size="sm"
        variant={variant}
        iconRight={ChevronDown}
        full={variant === "secondary"}
        className={variant === "secondary" ? "justify-between" : ""}
        aria-haspopup="menu"
        aria-expanded={!!at}
        data-testid="speech-model"
        title={`${t("辨識模型")}${active ? `\n${active.path ? t("在這台電腦裡") : t("還沒下載（{size}）", { size: sizeText(active.size_mb) })}` : ""}`}
        onClick={(e) => {
          if (at) return setAt(null);
          setAt(e.currentTarget.getBoundingClientRect());
          void refresh();
        }}
      >
        {active?.name ?? "…"}
      </Button>
      {at && models && <MenuPanel anchor={{ rect: at, side: "bottom" }} items={items()} minWidthClass="min-w-[250px]" onClose={() => setAt(null)} />}
    </>
  );
}
