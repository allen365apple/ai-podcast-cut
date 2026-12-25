// 最後更新：2026-12-26 00:39（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：拿掉口頭禪與只保留
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Scissors, Search, X } from "lucide-react";
import { findText, totalMs, type TextHit } from "../analysis/textSearch";
import { useT } from "../i18n";
import { usePlayback } from "../store/playback";
import { useTimeline } from "../store/timeline";
import { cutRanges } from "../timeline/selectionActions";
import { Button, IconButton } from "../ui/index";
import type { Transcript } from "../analysis/types";
import { formatMs } from "../time";

/** 逐字稿搜尋列：找一個詞，一個一個跳過去，或整集的它一次剪掉。 */
export default function TranscriptSearch({
  mediaId,
  transcript,
  onHits,
  onClose,
}: {
  mediaId: string;
  transcript: Transcript;
  /** 把命中交給逐字稿畫底色；目前跳到第幾個也一起給。 */
  onHits: (hits: TextHit[], activeIdx: number) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const seek = usePlayback((s) => s.seek);
  const setSelection = useTimeline((s) => s.setSelection);

  const hits = useMemo(() => findText(transcript, query), [transcript, query]);

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => setAt(0), [query]);
  useEffect(() => onHits(hits, at), [hits, at, onHits]);
  // 收起來的時候要把底色一起收掉，不然剩下一堆黃字沒人負責
  useEffect(() => () => onHits([], 0), [onHits]);

  const go = (next: number) => {
    if (!hits.length) return;
    const i = ((next % hits.length) + hits.length) % hits.length;
    setAt(i);
    seek(hits[i].startMs);
    setSelection({ startMs: hits[i].startMs, endMs: hits[i].endMs, words: true });
  };

  const cutAll = () => {
    if (!hits.length) return;
    cutRanges(mediaId, hits, "剪掉全部");
  };

  return (
    <div className="shrink-0 border-b border-fg/10 bg-panel px-3 py-2">
      <div className="flex items-center gap-2">
        <Search size={14} className="text-fg/40 shrink-0" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            if (e.key === "Enter") go(e.shiftKey ? at - 1 : at + 1);
            e.stopPropagation();
          }}
          placeholder={t("搜尋")}
          className="flex-1 min-w-0 bg-transparent text-[13px] outline-none placeholder:text-fg/30"
        />
        {query.trim() !== "" && (
          <span className="mono text-[11px] text-fg/50 tabular-nums shrink-0">
            {hits.length ? `${at + 1} / ${hits.length} · ${formatMs(totalMs(hits), { millis: false })}` : t("沒有命中")}
          </span>
        )}
        <IconButton icon={ChevronUp} label={t("上一個（Shift+Enter）")} disabled={!hits.length} onClick={() => go(at - 1)} />
        <IconButton icon={ChevronDown} label={t("下一個（Enter）")} disabled={!hits.length} onClick={() => go(at + 1)} />
        <Button size="sm" variant="danger" icon={Scissors} disabled={!hits.length} onClick={cutAll} title={t("命中的全部剪掉")}>
          {hits.length}
        </Button>
        <IconButton icon={X} label={t("關閉搜尋（Esc）")} onClick={onClose} />
      </div>
    </div>
  );
}
