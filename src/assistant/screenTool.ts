// 最後更新：2026-12-31 05:29（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：同一顆按鈕每一列都有的，要講是哪一列才亮，不再指到第一列
import { t as tr } from "../i18n";
import { among, ToolError, text, type Args, type ToolOut, type ToolSpec, type Wait } from "./kit";
import { PANEL, showPanel, shown } from "./panels";
import { closedPanels, everything, goTo, guideText, howTo, lineOf, match, onRow, type Spot } from "./screen";

const LIST_MAX = 12;
const STR = { type: "string" } as const;

/** 給使用者的卡片：「帶我去」。 */
export const spotOf = (s: Spot): NonNullable<ToolOut["spot"]> => ({ kind: "spot", key: s.key, name: s.name, where: howTo(s) });

/** 一項在哪裡，講給 AI 聽。 */
const at = (s: Spot) => `「${s.name}」：${s.path ? "" : `${s.area}${s.row ? `，「${s.row}」那一列` : ""}，`}${lineOf(s)}`;

function closedLine(): string {
  const off = closedPanels();
  return off.length ? `關著的面板：${off.map((x) => `${x.name}（panel: "${x.panel}"）`).join("、")}。要找的東西可能在裡面，給 panel 會先打開再找。` : "";
}

/** 要等畫面：剛打開的面板下一格才長出來。 */
async function look(_mediaId: string, args: Args, wait: Wait): Promise<ToolOut> {
  const name = among(args.panel, "panel", Object.keys(PANEL));
  if (name && !shown().has(PANEL[name].id)) {
    showPanel(PANEL[name].id, true);
    await new Promise((done) => setTimeout(done, 350));
  }
  const all = everything();
  const point = text(args.point, 80);
  const q = point || text(args.query, 80);
  if (!q) return { label: tr("看畫面上有哪些按鈕"), text: `${guideText(all)}\n\n${closedLine()}` };
  const hits = match(all, q);
  if (!hits.length) return { label: tr("找「{q}」在哪裡", { q }), text: `畫面上和選單裡沒有「${q}」。換個說法再找，或不給 query 看全部。${closedLine()}` };
  if (!point) return { label: tr("找「{q}」在哪裡", { q }), text: `${hits.slice(0, LIST_MAX).map(at).join("\n")}\n${closedLine()}` };
  const { spot: s, rows } = onRow(hits, text(args.row, 120) || (hits[0].row && q.includes(hits[0].row) ? hits[0].row : ""));
  if (!s) return { label: tr("找「{q}」在哪裡", { q }), text: `「${hits[0].name}」每一列都有一顆，還沒亮。再叫一次，row 給是哪一列：${rows.slice(0, 20).join("、")}` };
  if (!wait.live()) return { label: "", text: "" };
  if (!(await goTo(s.key))) throw new ToolError(`找得到「${s.name}」，但現在帶不過去。用講的：${at(s)}`);
  const others = hits.slice(1, 4).filter((x) => x.name === s.name);
  return { label: "", spot: spotOf(s), text: `已經把那裡亮給他看了，對話裡也多了一顆「帶我去：${s.name}」。沒有替他按。照這個講：${at(s)}${others.length ? `\n也可以：${others.map(at).join("；")}` : ""}` };
}

export const SCREEN_TOOL: ToolSpec = {
  name: "find_on_screen",
  description:
    "畫面上每一顆按鈕、☰ 選單、右鍵選單在哪裡、怎麼按（從現在的畫面讀的，一定是真的）。使用者問「在哪裡」「怎麼按」「教我」「帶我去」「我自己想…」，或某件事要他自己按時，先用這個，不要憑印象，也不要說沒有。query 找相關的（不給就列全部；使用者的說法跟畫面上的字常常不一樣，找不到就看全部）。知道是哪一顆了就給 point（畫面上的名字或列出來的指令），會亮給他看、對話裡多一顆「帶我去」，不會替他按；一次最多指兩個；每一列都有的按鈕（檔案、軌道、章節）要一起給 row，是哪一列的名字。panel 會先打開那一塊再找（聲音、效果平常是關著的）。",
  inputSchema: { type: "object", properties: { query: STR, point: STR, row: STR, panel: { type: "string", enum: Object.keys(PANEL) } }, additionalProperties: false },
  run: () => {
    throw new ToolError("這個工具要等畫面。");
  },
  later: look,
};
