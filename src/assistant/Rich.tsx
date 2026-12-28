// 最後更新：2026-12-28 22:58（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：AI 回覆的排版（粗體、清單、程式碼、可點的時間與句子）
// AI 回覆的排版：段落、清單、粗體、程式碼，還有可以點的位置（12:34、第 88 句，點了跳過去聽）。
// 只認這幾種，其餘照原樣顯示：AI 的回覆是資料，不當成 HTML。
import { Fragment, type ReactNode } from "react";
import { seek, seekSrc } from "../engine/player";
import { useT } from "../i18n";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { pieces } from "./record";

function jumpTo(index: number): void {
  const id = useProject.getState().activeMediaId;
  const s = id ? useTranscript.getState().byMedia[id]?.sentences[index] : null;
  if (s) seekSrc(s.startMs);
}

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;

function Inline({ text }: { text: string }) {
  const t = useT();
  const refs = (s: string, key: string): ReactNode =>
    pieces(s).map((p, i) =>
      p.kind === "text" ? (
        <Fragment key={`${key}-${i}`}>{p.text}</Fragment>
      ) : (
        <button
          key={`${key}-${i}`}
          type="button"
          title={t("跳到這裡聽")}
          onClick={() => (p.kind === "time" ? seek(p.ms) : jumpTo(p.index))}
          className="rounded px-0.5 font-medium tabular-nums text-fg underline decoration-fg/30 underline-offset-2 hover:bg-fg/10 hover:decoration-fg/60"
        >
          {p.text}
        </button>
      ),
    );
  return (
    <>
      {text.split(INLINE).map((x, i) =>
        x.startsWith("**") && x.endsWith("**") && x.length > 4 ? (
          <strong key={i} className="font-semibold text-fg">
            {refs(x.slice(2, -2), `b${i}`)}
          </strong>
        ) : x.startsWith("`") && x.endsWith("`") && x.length > 2 ? (
          <code key={i} className="rounded bg-fg/8 px-1 py-px font-mono text-[0.92em]">
            {x.slice(1, -1)}
          </code>
        ) : (
          <Fragment key={i}>{refs(x, `t${i}`)}</Fragment>
        ),
      )}
    </>
  );
}

type Block = { kind: "p"; lines: string[] } | { kind: "list"; ordered: boolean; items: string[] } | { kind: "head"; text: string } | { kind: "code"; text: string };

const ITEM = /^\s*(?:[-*•]|(\d+)[.、)])\s+(.*)$/;

/** 把回覆切成段落、清單、小標、程式碼。 */
export function blocksOf(text: string): Block[] {
  const out: Block[] = [];
  let code: string[] | null = null;
  for (const line of text.replace(/\r/g, "").split("\n")) {
    if (line.trimStart().startsWith("```")) {
      if (code) out.push({ kind: "code", text: code.join("\n") });
      code = code ? null : [];
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    const last = out[out.length - 1];
    const item = ITEM.exec(line);
    const head = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (!line.trim()) out.push({ kind: "p", lines: [] });
    else if (head) out.push({ kind: "head", text: head[1] });
    else if (item) {
      const ordered = item[1] !== undefined;
      if (last?.kind === "list" && last.ordered === ordered) last.items.push(item[2]);
      else out.push({ kind: "list", ordered, items: [item[2]] });
    } else if (last?.kind === "p" && last.lines.length) last.lines.push(line);
    else out.push({ kind: "p", lines: [line] });
  }
  // 還在串流中、沒收尾的程式碼區塊
  if (code) out.push({ kind: "code", text: code.join("\n") });
  return out.filter((b) => b.kind !== "p" || b.lines.length);
}

export default function Rich({ text }: { text: string }) {
  return (
    <div className="space-y-2 break-words text-[13px] leading-relaxed text-fg/85">
      {blocksOf(text).map((b, i) =>
        b.kind === "head" ? (
          <p key={i} className="pt-1 font-semibold text-fg">
            <Inline text={b.text} />
          </p>
        ) : b.kind === "code" ? (
          <pre key={i} className="overflow-x-auto rounded bg-fg/6 px-2.5 py-2 font-mono text-[12px] leading-snug">
            {b.text}
          </pre>
        ) : b.kind === "list" ? (
          b.ordered ? (
            <ol key={i} className="list-decimal space-y-1 pl-5 marker:text-fg/45">
              {b.items.map((x, k) => (
                <li key={k}>
                  <Inline text={x} />
                </li>
              ))}
            </ol>
          ) : (
            <ul key={i} className="list-disc space-y-1 pl-5 marker:text-fg/35">
              {b.items.map((x, k) => (
                <li key={k}>
                  <Inline text={x} />
                </li>
              ))}
            </ul>
          )
        ) : (
          <p key={i} className="whitespace-pre-wrap">
            <Inline text={b.lines.join("\n")} />
          </p>
        ),
      )}
    </div>
  );
}
