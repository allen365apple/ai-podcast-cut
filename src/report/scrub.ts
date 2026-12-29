// 最後更新：2026-12-29 20:15（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：回報問題之前，把個人路徑、檔名、信箱、金鑰遮掉
// 回報會公開在 GitHub 上。錯誤訊息裡常有完整路徑和檔名（檔名多半就是集名），寧可多遮。

const EXT = "wav|mp3|m4a|flac|aac|ogg|opus|aiff?|mp4|mov|mkv|webm|srt|vtt|json|txt|md|drt|xml";
/** 路徑裡可以有空白和中文，所以一路吃到引號、括號、換行、或「：」「: 」這種接下一句的地方。 */
const REST = "(?:(?!:\\s|[\\n\"'`「」『』<>|：（）()，。；]).)*";
/** Mac、Windows 的路徑。認得副檔名、後面也沒有斜線了，就停在那裡，留下後面的錯誤原因。 */
const PATH = new RegExp(`(?:file://|(?<![\\w/.:])/(?:Users|Volumes|private|var|tmp|home|Applications|Library|opt)/|(?<![A-Za-z])[A-Za-z]:[\\\\/](?!/)|\\\\\\\\)(?:${REST}?\\.(?:${EXT})(?!\\w)(?!${REST}[\\\\/])|${REST})`, "gi");
const FILE = new RegExp(`[^\\s"'\`「」『』<>|：:（）()，。；/\\\\〈〉]+\\.(${EXT})(?!\\w|(?<=〈檔案\\.\\w+)〉)`, "gi");
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const KEY = /\b(?:sk|ghp|gho|ghs|github_pat|AIza|xox[abp])[-_]?[A-Za-z0-9_-]{12,}/g;

const file = (ext?: string) => (ext ? `〈檔案.${ext.toLowerCase()}〉` : "〈檔案〉");

/** names：這個專案的名字、音檔的名字，出現就遮掉。 */
export function scrub(text: string, names: readonly string[] = []): string {
  let s = text;
  // 長的先換，免得「EP1」先把「EP1 特別集」切開
  for (const n of [...names].map((x) => x.trim()).filter((x) => x.length > 1).sort((a, b) => b.length - a.length)) s = s.split(n).join("〈名稱〉");
  return s
    .replace(PATH, (m) => file(new RegExp(`\\.(${EXT})\\s*$`, "i").exec(m)?.[1]))
    .replace(FILE, (_, ext: string) => file(ext))
    .replace(EMAIL, "〈信箱〉")
    .replace(KEY, "〈金鑰〉");
}
