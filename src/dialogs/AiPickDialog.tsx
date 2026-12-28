// 最後更新：2026-12-28 22:07（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：分析章節前可以交代 AI：合併、拆開哪幾段，AI 以現在的章節為底去改
// 分析章節之前先確認用哪個 AI：讀完整集會用到使用者自己的額度，每次都讓他看一眼再開始。
// 中間就是工具列「選 AI」的那一份，在這裡換了之後到處都跟著換。
import { useState } from "react";
import { Bot } from "lucide-react";
import { NOTE_MAX } from "../analysis/outline";
import { useT } from "../i18n";
import { choiceOf, EFFORT_LABEL } from "../llm/models";
import { runOutline } from "../pipeline/outline";
import { useChapters } from "../store/chapters";
import { useEdits } from "../store/edits";
import { aiName, aiState, useSettings } from "../store/settings";
import { Button, Modal, Textarea } from "../ui/index";
import AiBackendSettings from "./AiBackendSettings";

export default function AiPickDialog({ mediaId, free = false, onClose }: { mediaId: string; free?: boolean; onClose: () => void }) {
  const t = useT();
  const backend = useSettings((x) => x.s.agent_backend || "claude");
  const s = useSettings((x) => x.s);
  const live = useSettings((x) => x.models[backend]);
  const ready = useSettings((x) => aiState(backend, x) === "ready");
  const { model, effort } = choiceOf(backend, s, live);
  const picked = [t(aiName(backend)), model?.name, model && effort ? t(EFFORT_LABEL[effort] ?? effort) : null].filter(Boolean).join("・");
  // 同一顆「分析」在三種情況做的事不一樣，開始之前講清楚
  const painted = useEdits((x) => (x.sections[mediaId]?.length ?? 0) > 0);
  // 每次都從空的開始：上次寫的「第 2、3 段合起來」這次編號已經不一樣了
  const [note, setNote] = useState("");
  const told = note.trim().length > 0;
  // 他說的「第幾段」對的是面板上現在列的這一份
  const { parts } = useChapters(mediaId);
  const has = parts.length > 0;
  const what = !painted
    ? told && has
      ? t("AI 會以現在這份為底，照你交代的去改；改好會照章節把時間軸切開、每段上不同的顏色。")
      : t("AI 讀完整集，自己分成幾大段和小重點。分好會照章節把時間軸切開、每段上不同的顏色。")
    : free
      ? told && has
        ? t("AI 會以現在「AI 自己分」的這份為底，照你交代的去改。時間軸先不動，要用這一份再按旁邊的刷子。")
        : t("不看顏色，AI 自己從頭分一份。時間軸先不動，要用這一份再按旁邊的刷子。")
      : told
        ? t("AI 會以現在的章節為底，照你交代的去改，時間軸上的章節跟著換（可以復原）。你沒提到的段落，位置和顏色不動。")
        : t("你分好的段落和顏色不動，AI 只補上名字和裡面的小重點。想合併或拆開哪幾段，寫在下面。");
  const start = () => {
    onClose();
    void runOutline(mediaId, { free, note });
  };
  return (
    <Modal
      title={t("用哪個 AI 分析章節？")}
      icon={Bot}
      size="md"
      onClose={onClose}
      bodyClassName=""
      footer={
        <>
          <span className="mr-auto min-w-0 truncate text-xs text-fg/55" data-testid="ai-pick-choice" title={t("讀完整集大約一分鐘，推理越強越久\n會用到你自己的 AI 額度")}>
            {picked}
          </span>
          <Button onClick={onClose}>{t("取消")}</Button>
          <Button variant="primary" disabled={!ready} title={ready ? undefined : t("先在上面登入或設定好這個 AI")} onClick={start} data-testid="ai-pick-start">
            {t("開始分析")}
          </Button>
        </>
      }
    >
      <p className="px-5 pt-2.5 text-xs leading-relaxed text-fg/65" data-testid="ai-pick-what">
        {what}
      </p>
      <label className="block border-b border-fg/10 px-5 pb-3 pt-2">
        <span className="mb-1 block text-xs font-medium text-fg/80">{t("有什麼要交代 AI 的？（可以不填）")}</span>
        <Textarea
          rows={3}
          maxLength={NOTE_MAX}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={has ? t("例如：第 2、3 段合成一段；最後兩段合成一段；第 5 段再拆成兩段") : t("例如：分細一點；來賓的名字是……；業配那一段自己一段")}
          className="w-full resize-y text-[13px] leading-relaxed"
          data-testid="ai-pick-note"
        />
      </label>
      <AiBackendSettings />
    </Modal>
  );
}
