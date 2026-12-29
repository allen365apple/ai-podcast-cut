// 最後更新：2026-12-29 17:50（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：看得到表格、一層一層的清單、引用、分隔線、連結、斜體、刪除線、待辦
// AI 回覆的排版：Markdown，加上可以點的位置（12:34、第 88 句，點了跳過去聽）。
// AI 的回覆是資料：裡面的 HTML 照原樣顯示成文字，圖片只給連結。
import { Fragment, useMemo, type ReactNode } from "react";
import { Check } from "lucide-react";
import { seek, seekSrc } from "../engine/player";
import { useT } from "../i18n";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { Icon } from "../ui/index";
import { markdown, type Token, type Tokens } from "./markdown";
import { pieces } from "./record";

function jumpTo(index: number): void {
  const id = useProject.getState().activeMediaId;
  const s = id ? useTranscript.getState().byMedia[id]?.sentences[index] : null;
  if (s) seekSrc(s.startMs);
}

/** 一般文字：裡面的時間、句子點得到。 */
function Refs({ text }: { text: string }) {
  const t = useT();
  return (
    <>
      {pieces(text).map((p, i) =>
        p.kind === "text" ? (
          <Fragment key={i}>{p.text}</Fragment>
        ) : (
          <button
            key={i}
            type="button"
            title={t("跳到這裡聽")}
            onClick={() => (p.kind === "time" ? seek(p.ms) : jumpTo(p.index))}
            className="-mx-0.5 whitespace-nowrap rounded px-0.5 font-medium tabular-nums text-fg underline decoration-fg/30 underline-offset-2 hover:bg-fg/10 hover:decoration-fg/60"
          >
            {p.text}
          </button>
        ),
      )}
    </>
  );
}

const all = (tokens: readonly Token[] | undefined): ReactNode => tokens?.map((x, i) => <One key={i} token={x} />);

const HEAD = ["text-[15px]", "text-[14px]"];

/** 一塊 Markdown。不認得的照原樣顯示。 */
function One({ token }: { token: Token }): ReactNode {
  switch (token.type) {
    case "space":
    case "def":
      return null;
    case "heading":
      return <p className={`pt-1 font-semibold text-fg ${HEAD[token.depth - 1] ?? ""}`}>{all(token.tokens)}</p>;
    case "paragraph":
      return <p>{all(token.tokens)}</p>;
    case "strong":
      return <strong className="font-semibold text-fg">{all(token.tokens)}</strong>;
    case "em":
      return <em>{all(token.tokens)}</em>;
    case "del":
      return <del className="text-fg/50">{all(token.tokens)}</del>;
    case "codespan":
      return <code className="rounded bg-fg/8 px-1 py-px font-mono text-[0.92em]">{token.text}</code>;
    case "code":
      return <pre className="overflow-x-auto rounded bg-fg/6 px-2.5 py-2 font-mono text-[12px] leading-snug">{token.text}</pre>;
    case "br":
      return <br />;
    case "hr":
      return <hr className="border-fg/10" />;
    case "blockquote":
      return <blockquote className="space-y-2 border-l-2 border-fg/20 pl-3 text-fg/65">{all(token.tokens)}</blockquote>;
    case "link":
    case "image":
      return /^(https?:|mailto:)/i.test(token.href) ? (
        <a href={token.href} target="_blank" rel="noreferrer noopener" title={token.href} className="break-all text-fg underline decoration-fg/30 underline-offset-2 hover:decoration-fg/60">
          {token.type === "image" ? token.text || token.href : all(token.tokens)}
        </a>
      ) : (
        token.raw
      );
    case "list":
      return <List list={token as Tokens.List} />;
    case "table":
      return <Table table={token as Tokens.Table} />;
    case "escape":
      return token.text;
    case "text":
      return "tokens" in token && token.tokens ? all(token.tokens) : <Refs text={token.text} />;
    default:
      return <span className="whitespace-pre-wrap">{token.raw.trimEnd()}</span>;
  }
}

function List({ list }: { list: Tokens.List }) {
  const items = list.items.map((x, i) => (
    <li key={i} className={x.task ? "flex list-none gap-1.5" : "space-y-1"}>
      {x.task ? (
        <>
          <span aria-hidden className={`-ml-5 mt-[3px] grid h-3.5 w-3.5 shrink-0 place-items-center rounded-[3px] border ${x.checked ? "border-transparent bg-fg/25 text-fg" : "border-fg/30"}`}>
            {x.checked && <Icon icon={Check} size={10} />}
          </span>
          <div className="min-w-0 space-y-1">{all(x.tokens.filter((k) => k.type !== "checkbox"))}</div>
        </>
      ) : (
        all(x.tokens)
      )}
    </li>
  ));
  return list.ordered ? (
    <ol start={list.start || 1} className="list-decimal space-y-1 pl-5 marker:text-fg/45">
      {items}
    </ol>
  ) : (
    <ul className="list-disc space-y-1 pl-5 marker:text-fg/35">{items}</ul>
  );
}

const ALIGN = { left: "text-left", center: "text-center", right: "text-right" } as const;

/** 表格：面板窄的時候字會折行，真的放不下才左右捲。 */
function Table({ table }: { table: Tokens.Table }) {
  const side = (i: number) => ALIGN[table.align[i] ?? "left"];
  return (
    <div className="overflow-x-auto rounded-md border border-fg/10">
      <table className="w-full border-collapse text-[12px] leading-snug">
        <thead className="bg-fg/5 text-fg/55">
          <tr>
            {table.header.map((c, i) => (
              <th key={i} scope="col" className={`whitespace-nowrap px-2 py-1.5 font-medium ${side(i)}`}>
                {all(c.tokens)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r, k) => (
            <tr key={k} className="border-t border-fg/8">
              {r.map((c, i) => (
                <td key={i} className={`min-w-[3.5em] px-2 py-1.5 align-top ${side(i)}`}>
                  {all(c.tokens)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Rich({ text }: { text: string }) {
  // 打字時整個窗格會一直重畫，沒變的回覆不用重切
  const tokens = useMemo(() => markdown(text), [text]);
  return <div className="space-y-2 break-words text-[13px] leading-relaxed text-fg/85">{all(tokens)}</div>;
}
