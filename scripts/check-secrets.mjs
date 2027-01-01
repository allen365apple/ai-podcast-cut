// 最後更新：2027-01-02 04:59（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：確定可以公開的聲音檔要在清單裡，路徑和內容都對得上才放行
// push 前的祕密掃描：只掃 git 追蹤的檔案，找 API key / token 樣式與不該入庫的檔名。
// 有命中就 exit 1（npm run check 會擋）。
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const files = execSync("git ls-files", { encoding: "utf-8" })
  .split(/\r?\n/)
  .filter(Boolean);

// 確定可以公開的聲音檔。路徑和內容（sha256）都要一樣才放行，換了檔案就要重新確認、改這裡
const PUBLIC_MEDIA = {
  // 新手教學的示範：編造的對話、合成的聲音
  "src-tauri/resources/practice/practice.mp3": "8a54290dca367c58766aa2d3746caf168c230565bf39f074655d47e969006d84",
  // 節目的開頭和中場配樂：節目自己的，專案負責人說可以公開
  "src-tauri/resources/music/opening.mp3": "a4b18f99977739a0969bf519ca86963362254051815a13c70003921aa814f2b8",
  "src-tauri/resources/music/break.mp3": "9d6d0ab1fd9e7a1ef02243e4c27fa6569326ce73b2c42ea51ccd465ff0dcbce7",
};
const isPublic = (f) => PUBLIC_MEDIA[f] === createHash("sha256").update(readFileSync(f)).digest("hex");

const badNames = files.filter((f) => /(^|\/)\.env(\..*)?$/.test(f) && !f.endsWith(".env.example"))
  // 這個專案是公開的：錄音、逐字稿、字幕、專案檔、剪接檔都可能是還沒播的節目內容
  .concat(files.filter((f) => /\.(aicut\.json|剪輯經驗\.json|wav|mp3|m4a|flac|aiff?|ogg|opus|srt|vtt|drt)$/i.test(f) && !isPublic(f)));

const patterns = [
  { name: "X-API-Key literal", re: /x-api-key\s*[:=]\s*["']?[A-Za-z0-9_\-]{12,}/i },
  { name: "TTS_API_KEY value", re: /(AICUT_TTLS_API_KEY|TTS_API_KEY)\s*=\s*["']?[A-Za-z0-9_\-]{8,}/ },
  { name: "Anthropic key", re: /sk-ant-[A-Za-z0-9_\-]{20,}/ },
  { name: "generic sk- key", re: /\bsk-[A-Za-z0-9]{24,}\b/ },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { name: "Bearer literal", re: /Bearer\s+[A-Za-z0-9_\-\.]{24,}/ },
];

const hits = [];
for (const f of files) {
  if (/\.(png|ico|icns|jpg|jpeg|webp|woff2?|mp3|wav|ogg|lock)$/i.test(f)) continue;
  let text;
  try {
    text = readFileSync(f, "utf-8");
  } catch {
    continue;
  }
  for (const p of patterns) {
    const m = text.match(p.re);
    if (m) hits.push(`${f}: ${p.name} → ${m[0].slice(0, 24)}…`);
  }
}

if (badNames.length || hits.length) {
  console.error("[check-secrets] 發現不該入庫的內容：");
  for (const n of badNames) console.error("  不該放進來的檔案：", n);
  for (const h of hits) console.error("  ", h);
  process.exit(1);
}
console.log(`[check-secrets] OK（掃描 ${files.length} 個檔案）`);
