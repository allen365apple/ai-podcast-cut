// 最後更新：2026-12-31 02:14（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：小字亮一點，配合 AI 助手的底色
// AI 列的段落。勾好按下去就直接做（一筆復原），不用再等 AI 回一輪；它下一句會知道勾了哪些。
// 兩種：可以剪的（剪掉）、精華（複製到最前面，正片不動）。
import { useMemo } from "react";
import { ArrowUpToLine, Scissors } from "lucide-react";
import { seekSrc } from "../engine/player";
import { useT } from "../i18n";
import { useChat } from "../store/chat";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { formatDuration } from "../time";
import { useDerived } from "../tracks/current";
import { toOut } from "../tracks/derive";
import { Button, Icon } from "../ui/index";
import { outAfter, pickRows } from "./pick";
import type { Part } from "./record";

export default function PickList({ part, mediaId, msgId }: { part: Extract<Part, { kind: "pick" }>; mediaId: string; msgId: string }) {
  const t = useT();
  const d = useDerived(mediaId);
  const transcript = useTranscript((s) => s.byMedia[mediaId]);
  const locked = !!d.tl.tracks[0]?.locked;
  const here = useProject((s) => s.activeMediaId === mediaId);
  const busy = useChat((s) => !!s.running);
  const front = part.use === "front";
  const rows = useMemo(() => pickRows(part.items, transcript, d, part.use), [part.items, transcript, d, part.use]);
  const open = rows.flatMap((r, i) => (r.state === "open" ? [i] : []));
  const picked = open.filter((i) => part.picked.includes(i));
  const after = useMemo(() => (front ? 0 : outAfter(mediaId, rows.filter((_, i) => part.picked.includes(i)), d)), [front, mediaId, rows, part.picked, d]);
  const total = picked.reduce((s, i) => s + rows[i].leftMs, 0);
  const set = (next: number[]) => useChat.getState().pick(mediaId, msgId, next);
  const why = busy ? t("AI 還在回，等它說完") : locked ? t("主軌鎖住了，先解鎖") : !here ? t("先切回這個錄音") : !picked.length ? (front ? t("先勾要當精華的段落") : t("先勾要剪掉的段落")) : front ? t("複製到最前面，正片裡的原位不動\n⌘Z 可以復原") : t("剪掉勾起來的段落\n⌘Z 可以復原");
  const over = part.targetMs ? after - part.targetMs : 0;

  return (
    <div className="overflow-hidden rounded-2xl border border-fg/12 bg-fg/[0.03] text-[13px]" data-testid="ai-pick" data-use={part.use ?? "cut"}>
      <ul className="divide-y divide-fg/8">
        {rows.map((r, i) => (
          <li key={i} className={`flex items-start gap-2 px-[13px] py-2 ${r.state === "open" ? "" : "text-fg/40"}`} data-state={r.state}>
            <label className={`flex min-w-0 flex-1 items-start gap-2 ${r.state === "open" ? "cursor-pointer" : ""}`} title={r.state === "stale" ? t("逐字稿換過，這一段對不上了") : r.state === "front" ? t("已經放到最前面了") : undefined}>
              {r.state === "cut" ? (
                <Icon icon={Scissors} size={13} className="mt-[3px] shrink-0" />
              ) : r.state === "front" ? (
                <Icon icon={ArrowUpToLine} size={13} className="mt-[3px] shrink-0" />
              ) : (
                <input type="checkbox" className="mt-[3px] shrink-0" checked={r.state === "open" && part.picked.includes(i)} disabled={r.state !== "open"} onChange={(e) => {
                    set(e.target.checked ? [...part.picked, i] : part.picked.filter((x) => x !== i));
                    e.target.blur(); // 焦點留在勾選框上的話，空白鍵會變成取消勾選，不是播放
                  }} />
              )}
              <span className="min-w-0 break-words leading-snug">
                <span className={r.state === "cut" ? "line-through decoration-fg/40" : "text-fg/90"}>{r.title}</span>
                {r.why && r.state === "open" && <span className="mt-0.5 block text-xs text-fg/70">{r.why}</span>}
              </span>
            </label>
            {r.state === "open" && (
              <span className="flex shrink-0 flex-col items-end leading-snug tabular-nums">
                <button type="button" title={t("跳到這裡聽")} onClick={() => seekSrc(r.at)} className="rounded font-medium text-fg underline decoration-fg/30 underline-offset-2 hover:decoration-fg/60">
                  {formatDuration(toOut(d, r.at))}
                </button>
                <span className="mt-0.5 text-xs text-fg/70" title={t("這一段的長度")}>{front ? "" : "−"}{formatDuration(r.leftMs)}</span>
              </span>
            )}
          </li>
        ))}
      </ul>
      {open.length > 0 && (
        <div className="flex items-center gap-2 border-t border-fg/10 bg-fg/[0.03] px-[13px] py-2">
          <input
            type="checkbox"
            aria-label={t("全選")}
            title={t("全選")}
            checked={picked.length === open.length}
            ref={(el) => {
              if (el) el.indeterminate = picked.length > 0 && picked.length < open.length;
            }}
            onChange={(e) => {
              set(picked.length === open.length ? [] : open);
              e.target.blur();
            }}
            data-testid="ai-pick-all"
          />
          <span className="min-w-0 flex-1 text-xs leading-snug tabular-nums text-fg/70" data-testid="ai-pick-sum" data-after={Math.round(front ? total : after)}>
            {front ? (picked.length ? t("共 {len}", { len: formatDuration(total) }) : t("還沒勾")) : picked.length ? t("剪完 {len}", { len: formatDuration(after) }) : t("現在 {len}", { len: formatDuration(after) })}
            {!front && picked.length > 0 && <span className="text-fg/70">{t("（少 {len}）", { len: formatDuration(d.outMs - after) })}</span>}
            {part.targetMs ? <span className="block text-fg/70">{over > 0 ? t("離目標 {len} 還多 {more}", { len: formatDuration(part.targetMs), more: formatDuration(over) }) : t("到目標 {len} 了", { len: formatDuration(part.targetMs) })}</span> : null}
          </span>
          <span title={why}>
            <Button icon={front ? ArrowUpToLine : Scissors} disabled={busy || locked || !here || !picked.length} onClick={() => useChat.getState().cutPicked(mediaId, msgId)} data-testid="ai-pick-cut">
              {front ? t("複製到最前面") : picked.length ? t("剪掉 {n} 段", { n: picked.length }) : t("剪掉")}
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}
