// 最後更新：2026-12-29 04:02（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：團隊共用的詞表與上架規則包，頁面打開時自己帶入，不用每個人手動匯入
// 一個節目的夥伴共用同一份詞表和上架規則。這兩樣是節目自己的內容，不寫進程式：
// 放在程式資料夾 web/local/ 底下（安裝時一起放進去），頁面打開就讀；換了檔，下次打開就是新的。
// 沒有這兩個檔的電腦什麼都不會發生。
import { fromSettings, importGlossary, mergeGlossary, tidy, toSettings } from "../analysis/glossary";
import { t } from "../i18n";
import { useSettings } from "../store/settings";
import { usePublish } from "../store/shownotes";
import { toast } from "../ui";
import { isWeb } from "./env";

const PACK_URL = "/local/publish-pack.json";
const GLOSSARY_URL = "/local/glossary.txt";
/** 上次帶入的是哪一版詞表（內容的指紋）。同一版只帶一次，使用者之後自己刪掉的詞不會又跑回來。 */
const SEEN_KEY = "aicut:team:glossary";

async function read(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) return null;
    const text = await r.text();
    // 開發用的伺服器找不到檔會回首頁，那不是我們要的檔
    return text.trim() && !text.trimStart().startsWith("<") ? text : null;
  } catch {
    return null;
  }
}

function fingerprint(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}:${h >>> 0}`;
}

async function teamGlossary(): Promise<void> {
  const text = await read(GLOSSARY_URL);
  if (!text) return;
  const stamp = fingerprint(text);
  let seen: string | null = null;
  try {
    seen = localStorage.getItem(SEEN_KEY);
  } catch {
    /* 讀不到就當沒帶過 */
  }
  if (seen === stamp) return;
  const got = importGlossary(text, "glossary.txt");
  if (!got.entries.length) return;
  const s = useSettings.getState().s;
  const base = fromSettings(s.hotwords, s.corrections);
  // 跟按「匯入詞表」同一條路：只加新的，原本自己加的、改過的標記都不動
  const merged = tidy(mergeGlossary(base, got.entries));
  const next = toSettings(merged);
  if (next.hotwords !== (s.hotwords ?? "") || next.corrections !== (s.corrections ?? "")) {
    await useSettings.getState().save(next);
    const now = useSettings.getState().s;
    if (now.hotwords !== next.hotwords) return; // 沒存進去：下次打開再試
    toast.success(t("帶入共用詞表：{n} 個詞", { n: merged.length }));
  }
  try {
    localStorage.setItem(SEEN_KEY, stamp);
  } catch {
    /* 記不住只是下次再合一次，結果一樣 */
  }
}

async function teamPack(): Promise<void> {
  if (!usePublish.getState().wantsTeamPack()) return;
  const text = await read(PACK_URL);
  if (text) usePublish.getState().adoptTeamPack(text);
}

let once: Promise<void> | null = null;

/** 設定讀進來之後呼叫。整頁只做一次；桌面版不做。 */
export function loadTeamDefaults(): Promise<void> {
  if (!isWeb()) return Promise.resolve();
  return (once ??= Promise.all([teamPack(), teamGlossary()]).then(
    () => {},
    () => {},
  ));
}
