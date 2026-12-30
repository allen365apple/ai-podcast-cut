// 最後更新：2026-12-31 05:06（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：搬動過的內容：一筆一筆照成品的先後找
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Scissors } from "lucide-react";
import { findText, nearestHit, totalMs, type TextHit } from "../analysis/textSearch";
import { seekSrc } from "../engine/player";
import { useT } from "../i18n";
import { usePlayback } from "../store/playback";
import { useTimeline } from "../store/timeline";
import { cutRanges } from "../timeline/actions";
import { Button, IconButton } from "../ui/index";
import type { Transcript } from "../analysis/types";
import { formatDuration, formatMs } from "../time";
import { withOrigin } from "../journal/store";
import { useDerived } from "../tracks/current";
import { toOut } from "../tracks/derive";
import { orderOf } from "./order";

/**
 * 逐字稿搜尋列：找一個詞，一個一個跳過去，或整集的它一次剪掉。
 * 開關在逐字稿標題列的放大鏡（或 Ctrl+F），這裡不再放第二顆。
 */
export default function TranscriptSearch({
  mediaId,
  transcript,
  onHits,
  onClose,
}: {
  mediaId: string;
  transcript: Transcript;
  /** 把命中交給逐字稿畫底色；目前是第幾個也一起給。show 每變一次，逐字稿就把那一筆捲進畫面。 */
  onHits: (hits: TextHit[], activeIdx: number, show: number) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  /** at：目前是第幾筆；there：播放線已經帶過去了沒；show：要逐字稿把它捲進來的次數。 */
  const [pos, setPos] = useState({ at: 0, there: false, show: 0 });
  const inputRef = useRef<HTMLInputElement>(null);
  const setWords = useTimeline((s) => s.setWords);
  const d = useDerived(mediaId);

  const order = orderOf(transcript.words, d);
  const search = useCallback(
    (q: string) => {
      const list = findText(transcript, q);
      return order ? list.sort((a, b) => order.pos[a.wordIds[0]] - order.pos[b.wordIds[0]]) : list;
    },
    [transcript, order],
  );
  const hits = useMemo(() => search(query), [search, query]);
  // 逐字稿在搜尋開著的時候被改字，命中可能變少
  const at = Math.min(pos.at, hits.length - 1);

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => onHits(hits, at, pos.show), [hits, at, pos.show, onHits]);
  // 收起來的時候要把底色一起收掉，不然剩下一堆黃字沒人負責
  useEffect(() => () => onHits([], 0, 0), [onHits]);

  /** 打字：從播放線往後最近的那一筆先標起來。只動畫面不動播放線，他原本停的位置還在。 */
  const type = (value: string) => {
    setQuery(value);
    const { currentMs, outMs, playing } = usePlayback.getState();
    const found = search(value);
    const after = order ? found.findIndex((h) => order.to[order.pos[h.wordIds[0]]] >= outMs) : -1;
    const first = order && found.length ? Math.max(0, after) : nearestHit(found, currentMs);
    // 播放中畫面是跟著聲音走的，這時候帶過去馬上又會被帶回來
    setPos((p) => ({ at: Math.max(0, first), there: false, show: first >= 0 && !playing ? p.show + 1 : p.show }));
  };

  /** 播放線跳到第 next 筆，選起來，畫面帶過去。 */
  const go = (next: number) => {
    if (!hits.length) return;
    const i = ((next % hits.length) + hits.length) % hits.length;
    setPos((p) => ({ at: i, there: true, show: p.show + 1 }));
    seekSrc(hits[i].startMs);
    setWords({ startMs: hits[i].startMs, endMs: hits[i].endMs });
  };
  // 標起來的那一筆播放線還沒過去：第一下就是去那裡，不是跳到下一筆
  const forward = () => go(pos.there ? at + 1 : at);
  const back = () => go(at - 1);

  const cutAll = () => {
    if (!hits.length) return;
    withOrigin("search", () => cutRanges(mediaId, hits, "剪掉全部"));
  };

  return (
    <div className="shrink-0 border-b border-fg/10 bg-panel px-3 py-2" data-testid="transcript-search">
      <div className="flex items-center gap-2">
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            // 注音、拼音選字時按的 Enter 是在選字，不是要跳
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") {
              // 選起來的是搜尋帶過去的那一筆：不找了就放掉，接著按 Delete 才不會剪到它
              const { words, clearSelection } = useTimeline.getState();
              if (words && hits.some((h) => h.startMs === words.startMs && h.endMs === words.endMs)) clearSelection();
              onClose();
            }
            if (e.key === "Enter") (e.shiftKey ? back : forward)();
          }}
          placeholder={t("搜尋")}
          className="flex-1 min-w-0 bg-transparent text-[13px] outline-none placeholder:text-fg/30"
        />
        {query.trim() !== "" && (
          <span className="mono text-[11px] text-fg/50 tabular-nums shrink-0">
            {hits.length ? `${at + 1} / ${hits.length} · ${formatMs(toOut(d, hits[at].startMs), { millis: false })}` : t("沒有命中")}
          </span>
        )}
        <IconButton icon={ChevronUp} label={t("上一個（Shift+Enter）")} disabled={!hits.length} onClick={back} />
        <IconButton icon={ChevronDown} label={t("下一個（Enter）")} disabled={!hits.length} onClick={forward} />
        <Button size="sm" variant="danger" icon={Scissors} disabled={!hits.length} onClick={cutAll} title={t("找到的 {n} 處全部剪掉，共 {len}", { n: hits.length, len: formatDuration(totalMs(hits)) })}>
          {hits.length}
        </Button>
      </div>
    </div>
  );
}
